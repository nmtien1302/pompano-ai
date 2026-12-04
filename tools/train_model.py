#!/usr/bin/env python3
"""POMPANO AI - sinh du lieu mau gia lap va huan luyen mo hinh nhung cho ESP32.

Thiet bi trong bo IoT chi co cam bien nhiet do (DS18B20) va pH (qua ADS1115),
khong co dau do oxy hoa tan (DO). Script nay:
  1. Sinh du lieu gia lap nuoi ca chim vay vang (nuoc lo/man) theo mo hinh vat ly:
     nhiet do ngay-dem, quang hop/ho hap, pH di theo DO, cac su co bat thuong.
  2. Huan luyen mo hinh hoi quy uoc tinh ty le bao hoa DO tu (pH, gio, nhiet do).
  3. Huan luyen bo phat hien bat thuong Gaussian (khoang cach Mahalanobis) tren
     4 dac trung: nhiet do, pH, toc do thay doi nhiet do, toc do thay doi pH.
  4. Xuat tham so ra firmware/esp32_pompano/model_params.h va du lieu ra data/.

Chay:  python3 tools/train_model.py [--days 90] [--seed 7]
Chi can numpy.
"""
from __future__ import annotations

import argparse
import csv
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
HEADER_OUT = ROOT / "firmware" / "esp32_pompano" / "include" / "model_params.h"
DATA_DIR = ROOT / "data"

STEP_MIN = 1           # buoc mo phong 1 phut
SLOPE_WINDOW = 10      # so phut dung de tinh toc do thay doi (giong firmware)
SALINITY_PPT = 25.0    # do man mac dinh vung nuoi (phai trung config.h)
BASELINE_TAU_MIN = 24 * 60  # thiet bi tu hoc duong nen rieng cua ao trong ~24 gio


def do_saturation(temp_c: np.ndarray, salinity_ppt: float) -> np.ndarray:
    """Do hoa tan oxy bao hoa (mg/L), cong thuc da thuc nuoc ngot hieu chinh do man."""
    fresh = 14.62 - 0.3898 * temp_c + 0.006969 * temp_c**2 - 0.00005897 * temp_c**3
    return fresh * (1.0 - 0.0053 * salinity_ppt)


def features_do(ph: np.ndarray, hour: np.ndarray, temp: np.ndarray) -> np.ndarray:
    """Dac trung cho mo hinh DO. Thu tu phai trung voi firmware (doFeatures)."""
    ang = 2 * np.pi * hour / 24.0
    return np.column_stack([
        np.ones_like(ph),
        ph - 8.0,
        np.sin(ang),
        np.cos(ang),
        (ph - 8.0) * np.sin(ang),
        temp - 28.0,
    ])


def rolling_slope_per_hour(values: np.ndarray, window: int) -> np.ndarray:
    """Do doc hoi quy tuyen tinh tren `window` mau cuoi (don vi/gio), giong firmware."""
    x = np.arange(window, dtype=float) * STEP_MIN / 60.0
    x -= x.mean()
    denom = (x**2).sum()
    out = np.zeros_like(values)
    for i in range(window - 1, len(values)):
        seg = values[i - window + 1 : i + 1]
        out[i] = ((seg - seg.mean()) * x).sum() / denom
    out[: window - 1] = out[window - 1]
    return out


def ewma(values: np.ndarray, tau_min: float) -> np.ndarray:
    """Duong nen EWMA (hang so thoi gian tau_min phut) - firmware cap nhat giong het."""
    alpha = STEP_MIN / tau_min
    out = np.empty_like(values)
    acc = values[0]
    for i, v in enumerate(values):
        acc += alpha * (v - acc)
        out[i] = acc
    return out


def simulate_pond(rng: np.random.Generator, days: int, pond: str) -> dict[str, np.ndarray]:
    n = days * 24 * 60 // STEP_MIN
    t_min = np.arange(n) * STEP_MIN
    hour = (t_min / 60.0) % 24
    day = t_min / 1440.0

    # Dac tinh rieng tung ao/long
    base_temp = rng.uniform(27.0, 29.0)
    temp_amp = rng.uniform(0.6, 1.4)
    base_ph = rng.uniform(7.8, 8.1)
    stocking = rng.uniform(0.85, 1.15)       # mat do nuoi -> nhu cau oxy
    algae = rng.uniform(0.7, 1.3)            # muc do tao -> bien do quang hop

    seasonal = 0.8 * np.sin(2 * np.pi * day / 45 + rng.uniform(0, 6.28))
    weather = np.cumsum(rng.normal(0, 0.02, n))
    weather = weather - np.convolve(weather, np.ones(720) / 720, mode="same")
    temp = base_temp + seasonal + temp_amp * np.sin(2 * np.pi * (hour - 9) / 24) + 0.6 * weather

    sat = do_saturation(temp, SALINITY_PPT)
    photo = np.clip(np.sin(np.pi * (hour - 6) / 12), 0, None) ** 1.3        # 6h-18h
    ratio = 0.78 + 0.22 * algae * photo - 0.07 * (stocking - 1) - 0.05 * (1 - photo)
    ratio += rng.normal(0, 0.012, n)

    # pH tang khi quang hop manh (tieu thu CO2), giam ban dem
    ph = base_ph + 0.9 * (ratio - 0.8) + 0.03 * np.sin(2 * np.pi * day / 7) + rng.normal(0, 0.015, n)

    label = np.zeros(n, dtype=int)  # 0 binh thuong, 1 su co
    kind = np.array([""] * n, dtype=object)
    n_events = max(1, days // 4)
    for _ in range(n_events):
        start = int(rng.integers(120, n - 400))
        length = int(rng.integers(30, 240))
        ev = rng.choice(["oxy_tut", "ph_tang", "ph_giam", "nong_nhanh", "mua_lanh"])
        ramp = np.minimum(1.0, np.arange(length) / max(10, length / 3))
        sl = slice(start, start + length)
        if ev == "oxy_tut":
            ratio[sl] -= 0.35 * ramp
            ph[sl] -= 0.25 * ramp
        elif ev == "ph_tang":
            ph[sl] += 0.7 * ramp
        elif ev == "ph_giam":
            ph[sl] -= 0.8 * ramp
        elif ev == "nong_nhanh":
            temp[sl] += 3.0 * ramp
        else:  # mua lon: nhiet giam nhanh, pH giam
            temp[sl] -= 2.5 * ramp
            ph[sl] -= 0.4 * ramp
        label[sl] = 1
        kind[sl] = ev

    sat = do_saturation(temp, SALINITY_PPT)
    oxygen = np.clip(sat * ratio, 0.5, None)

    # Nhieu cam bien thuc te
    temp_meas = np.round(temp + rng.normal(0, 0.06, n), 2)
    ph_meas = np.round(ph + rng.normal(0, 0.02, n), 3)
    oxygen = np.round(oxygen, 3)

    return {
        "pond": np.array([pond] * n, dtype=object),
        "minute": t_min,
        "hour": hour,
        "temp": temp_meas,
        "ph": ph_meas,
        "oxygen": oxygen,
        "dtemp": rolling_slope_per_hour(temp_meas, SLOPE_WINDOW),
        "dph": rolling_slope_per_hour(ph_meas, SLOPE_WINDOW),
        "temp_base": ewma(temp_meas, BASELINE_TAU_MIN),
        "ph_base": ewma(ph_meas, BASELINE_TAU_MIN),
        "label": label,
        "event": kind,
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--days", type=int, default=90)
    parser.add_argument("--ponds", type=int, default=6)
    parser.add_argument("--seed", type=int, default=7)
    args = parser.parse_args()
    rng = np.random.default_rng(args.seed)

    ponds = [simulate_pond(rng, args.days, f"P{i + 1:02d}") for i in range(args.ponds)]
    data = {k: np.concatenate([p[k] for p in ponds]) for k in ponds[0]}
    n = len(data["temp"])
    test = np.zeros(n, dtype=bool)
    test[-len(ponds[-1]["temp"]):] = True          # ao cuoi dung de kiem tra
    normal = data["label"] == 0

    # ---- 1. Mo hinh uoc tinh DO: du doan ty le bao hoa ----
    sat = do_saturation(data["temp"], SALINITY_PPT)
    X = features_do(data["ph"], data["hour"], data["temp"])
    y = data["oxygen"] / sat
    tr = ~test
    lam = 1e-3
    w = np.linalg.solve(X[tr].T @ X[tr] + lam * np.eye(X.shape[1]), X[tr].T @ y[tr])
    pred = np.clip(X[test] @ w, 0.05, 1.4) * sat[test]
    true = data["oxygen"][test]
    mae = float(np.mean(np.abs(pred - true)))
    r2 = float(1 - np.sum((pred - true) ** 2) / np.sum((true - true.mean()) ** 2))
    below5 = true < 5.0
    hit = float(np.mean(pred[below5] < 5.3)) if below5.any() else float("nan")

    # ---- 2. Phat hien bat thuong Gaussian tren do lech so voi duong nen tu hoc ----
    warm = (data["minute"] >= BASELINE_TAU_MIN)  # bo giai doan thiet bi moi khoi dong
    F = np.column_stack([data["temp"] - data["temp_base"], data["ph"] - data["ph_base"], data["dtemp"], data["dph"]])
    normal = normal & warm
    mu = F[tr & normal].mean(axis=0)
    cov = np.cov(F[tr & normal].T) + np.eye(4) * 1e-6
    inv = np.linalg.inv(cov)
    d = F - mu
    maha = np.sqrt(np.einsum("ij,jk,ik->i", d, inv, d))
    threshold = float(np.quantile(maha[tr & normal], 0.995))
    alarm = maha > threshold
    incident = (data["label"] == 1) & warm
    tpr = float(np.mean(alarm[test & incident])) if (test & incident).any() else float("nan")
    fpr = float(np.mean(alarm[test & normal]))

    print(f"Du lieu: {n} mau ({args.ponds} ao x {args.days} ngay, buoc {STEP_MIN} phut)")
    print(f"DO  : MAE {mae:.3f} mg/L | R2 {r2:.3f} | bat duoc {hit * 100:.1f}% thoi diem DO<5 mg/L")
    print(f"Bat thuong: nguong {threshold:.2f} | phat hien su co {tpr * 100:.1f}% | bao dong nham {fpr * 100:.2f}%")

    # ---- Xuat du lieu (lay mau 15 phut de file gon) ----
    DATA_DIR.mkdir(exist_ok=True)
    keep = np.arange(n) % 15 == 0
    cols = ["pond", "minute", "hour", "temp", "ph", "oxygen", "dtemp", "dph", "label", "event"]
    with open(DATA_DIR / "synthetic_training.csv", "w", newline="", encoding="utf-8") as f:
        wr = csv.writer(f)
        wr.writerow(cols)
        for i in np.flatnonzero(keep):
            wr.writerow([data["pond"][i], int(data["minute"][i]), f"{data['hour'][i]:.3f}",
                         data["temp"][i], data["ph"][i], data["oxygen"][i],
                         f"{data['dtemp'][i]:.4f}", f"{data['dph'][i]:.4f}", data["label"][i], data["event"][i]])

    fmt = lambda arr: ", ".join(f"{v:.7g}f" for v in np.ravel(arr))
    HEADER_OUT.write_text(f"""// Tu dong sinh boi tools/train_model.py - KHONG sua tay.
// Du lieu huan luyen: {n} mau gia lap, {args.ponds} ao x {args.days} ngay, seed {args.seed}.
// DO  : MAE {mae:.3f} mg/L, R2 {r2:.3f} (tren ao kiem tra)
// Bat thuong: phat hien {tpr * 100:.1f}% su co, bao dong nham {fpr * 100:.2f}%
#pragma once

#define MODEL_SALINITY_PPT {SALINITY_PPT:.1f}f
#define MODEL_SLOPE_WINDOW_MIN {SLOPE_WINDOW}
#define MODEL_BASELINE_TAU_MIN {BASELINE_TAU_MIN}

// Uoc tinh ty le bao hoa DO: ratio = dot(DO_W, [1, pH-8, sin(h), cos(h), (pH-8)*sin(h), T-28])
static const float DO_W[6] = {{ {fmt(w)} }};

// Phat hien bat thuong: dac trung [T - T_nen, pH - pH_nen, dT/gio, dpH/gio]
static const float AN_MU[4] = {{ {fmt(mu)} }};
static const float AN_INV[4][4] = {{
  {{ {fmt(inv[0])} }},
  {{ {fmt(inv[1])} }},
  {{ {fmt(inv[2])} }},
  {{ {fmt(inv[3])} }},
}};
static const float AN_THRESHOLD = {threshold:.5f}f;
""", encoding="utf-8")
    print(f"Da ghi {HEADER_OUT.relative_to(ROOT)} va data/synthetic_training.csv")


if __name__ == "__main__":
    main()
