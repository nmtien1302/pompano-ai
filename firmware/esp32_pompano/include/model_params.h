// Tu dong sinh boi tools/train_model.py - KHONG sua tay.
// Du lieu huan luyen: 777600 mau gia lap, 6 ao x 90 ngay, seed 7.
// DO  : MAE 0.260 mg/L, R2 0.798 (tren ao kiem tra)
// Bat thuong: phat hien 86.6% su co, bao dong nham 0.55%
#pragma once

#define MODEL_SALINITY_PPT 25.0f
#define MODEL_SLOPE_WINDOW_MIN 10
#define MODEL_BASELINE_TAU_MIN 1440

// Uoc tinh ty le bao hoa DO: ratio = dot(DO_W, [1, pH-8, sin(h), cos(h), (pH-8)*sin(h), T-28])
static const float DO_W[6] = { 0.8186531f, 0.1374125f, -0.001490821f, -0.1115571f, 0.002431169f, -0.00256836f };

// Phat hien bat thuong: dac trung [T - T_nen, pH - pH_nen, dT/gio, dpH/gio]
static const float AN_MU[4] = { 0.00529565f, 0.001878877f, 0.00118383f, 0.001346099f };
static const float AN_INV[4][4] = {
  { 2.13849f, -11.51895f, 0.08336036f, 1.012148f },
  { -11.51895f, 179.7333f, -4.007849f, -11.05787f },
  { 0.08336036f, -4.007849f, 2.358975f, -0.5112312f },
  { 1.012148f, -11.05787f, -0.5112312f, 19.21965f },
};
static const float AN_THRESHOLD = 3.20063f;
