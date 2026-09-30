# POMPANO AI – Hướng dẫn chạy (localhost)

Yêu cầu: Node.js 20+, pnpm. Lần đầu: `pnpm install`.

## 1. Chạy demo (chọn 1 trong 3)

| Tình huống | Lệnh | Ao A01 lấy dữ liệu từ |
|---|---|---|
| Không có phần cứng | `pnpm demo` | ESP32 ảo |
| Mạch ESP32 thật cắm cáp USB vào laptop | `pnpm demo --usb` | Mạch thật (không cần Wi-Fi) |
| Mô phỏng Wokwi trong VS Code | `pnpm demo --wokwi` | Mạch Wokwi |

Mở trình duyệt: **http://localhost:3001** → mục **IoT & Cảm biến**.
Các ao còn lại (A02…B02) luôn do ESP32 ảo gửi. `Ctrl+C` để dừng tất cả.

Khi chạy `--usb`, gõ lệnh vào chính cửa sổ đó để gửi xuống mạch (xem mục 3).
Không mở Serial Monitor của Arduino/PlatformIO cùng lúc (cổng COM chỉ 1 chương trình dùng được).

## 2. Nạp firmware (thư mục `firmware/esp32_pompano`)

Mở thư mục này bằng VS Code + PlatformIO.

- Mạch thật: `pio run -e esp32 -t upload`
- Wokwi: `pio run -e wokwi` → `F1` → **Wokwi: Start Simulator** → chạy `pnpm demo --wokwi`

Sơ đồ nối dây (mạch thật):

| Linh kiện | Chân ESP32 |
|---|---|
| DS18B20 DATA (+ điện trở 4.7k lên 3V3) | GPIO4 |
| ADS1115 SDA / SCL (VDD 3V3, địa chỉ 0x48) | GPIO21 / GPIO22 |
| Module pH → ADS1115 A0 (điện áp < 3.3 V) | – |
| MicroSD CS / SCK / MISO / MOSI | GPIO5 / 18 / 19 / 23 |
| LED xanh / vàng / đỏ (qua 220 Ω) | GPIO25 / 26 / 27 |
| LM2596 chỉnh ra 5 V → chân VIN/5V, GND chung | – |

## 3. Lệnh Serial (lưu vào flash, không cần nạp lại)

| Lệnh | Tác dụng |
|---|---|
| `status` | Xem trạng thái mạch, Wi-Fi, hiệu chuẩn, AI |
| `wifi TenWifi MatKhau` | Gửi qua Wi-Fi (tên có dấu cách: `wifi "Ten Wifi" MatKhau`) |
| `wifi off` | Chỉ gửi qua cáp USB |
| `server 192.168.1.23` | IP LAN của laptop chạy dashboard (xem dòng `Network:` khi chạy `pnpm demo`) |
| `pond A01` | Đổi mã ao mạch gửi dữ liệu |
| `cal 6.86` rồi `cal 4.00` | Hiệu chuẩn pH 2 điểm khi ngâm đầu dò trong dung dịch chuẩn |
| `calreset` / `relearn` | Về hiệu chuẩn mặc định / AI học lại đường nền |

Gửi qua Wi-Fi: laptop và ESP32 phải chung mạng; nếu không nhận được dữ liệu, cho phép Node.js qua Windows Firewall (mạng Private).

## 4. Luồng dữ liệu

```
DS18B20 + pH(ADS1115) → ESP32: lọc trung vị, bù nhiệt, ước tính DO, AI phát hiện bất thường, ghi thẻ SD
   ├─ Wi-Fi: HTTP POST  ─────────────────────────┐
   └─ USB/Wokwi: dòng "TLM {...}" → esp32-bridge ─┴→ /api/telemetry → SSE → dashboard (localhost:3001)
```

Máy chủ bỏ qua mẫu trùng (cùng thiết bị + cùng `seq`), nên dùng cả Wi-Fi và USB cùng lúc vẫn không bị nhân đôi dữ liệu.
