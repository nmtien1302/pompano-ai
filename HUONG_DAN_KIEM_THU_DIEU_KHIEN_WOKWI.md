# POMPANO AIoT — Kiểm thử chủ động từ Dashboard

## Những gì đã thay đổi

- Khởi động Wokwi ở trạng thái **bình thường**: **pH 7.8, nhiệt độ 28°C, oxy 6.2 mg/L**. Các trị số này là **mô phỏng**, không đo từ cảm biến thật. Ngừng tự sinh biến động/sự cố ngẫu nhiên trong chế độ Wokwi. Firmware ESP32 thật (`pio run -e esp32`) vẫn đọc cảm biến như cũ.
- `Các tình huống kiểm thử` trên Dashboard có hai nút khác nhau:
  - **Kích hoạt trên Wokwi ESP32**: gửi lệnh qua API cục bộ và Wokwi Bridge; ESP32 gửi các mẫu mới (mỗi ~2 giây) về `/api/telemetry`. Trạng thái, biểu đồ, cảnh báo và AI phản hồi dựa trên mẫu nhận được.
  - **Chỉ xem thử trên giao diện**: không điều khiển ESP32 hoặc ghi dữ liệu vào server; dùng để xem Prototype UI khi Wokwi chưa chạy.
- Chế độ mặc định của các ao ảo A02–A04 cũng bình thường, không xảy ra lỗi ngẫu nhiên.
- Bổ sung biểu đồ có trục tự giãn để thấy 22°C/35°C hoặc pH, oxy vượt ngưỡng.
- AI hiện **đánh giá mức nguy cơ theo ngưỡng ngay khi dữ liệu mới đến**. Dự báo xu hướng 2–4 giờ xuất hiện **chỉ sau khi đủ ≥30 mẫu trải trên ≥10 phút**. Đây là ngoại suy xu hướng, **không phải dự báo tỷ lệ sống của cá từ mô hình đã kiểm chứng**. Trợ lý trang AI cũng có thể trả lời câu hỏi dự báo khi đủ dữ liệu.

## Cách cập nhật bản cũ

Sao lưu `pompano-ai-main` trước. **Giải nén ZIP bản cập nhật, chép đè toàn bộ thư mục và file bên trong `pompano-ai-main` mới vào `pompano-ai-main` cũ** (Merge/Replace file trùng tên; không xóa các thư mục cũ). Phải có cả file:

- `firmware/esp32_pompano/src/main.cpp` (QUAN TRỌNG — cần biên dịch lại Wokwi)
- `scripts/wokwi-bridge.mjs`, `scripts/manual-scenarios.mjs`, `scripts/virtual-esp32.mjs`
- `app/api/simulation/route.ts`, `app/_components/risk-banner.tsx`

## Chạy trên Windows / VS Code

Tất cả lệnh dưới đây bắt đầu tại thư mục gốc **pompano-ai-main**, nơi có `package.json`:

**Terminal 1 — website**

```powershell
pnpm install
pnpm dev
```

Mở **http://localhost:3001**. Nếu 3001 đã chạy thì không khởi động thêm một instance nữa.

**Terminal 2 — Wokwi Bridge**

```powershell
pnpm wokwi:bridge
```

Giữ Terminal này chạy. Bridge nghe Serial Wokwi ở `127.0.0.1:4000` và mở API điều khiển **nội bộ máy** ở `127.0.0.1:4001`.

**Terminal 3 — biên dịch firmware**

```powershell
cd firmware\esp32_pompano
pio run -e wokwi
```

Phải xuất hiện `SUCCESS`. Trong VS Code, mở `diagram.json`, bấm **Play Wokwi**. Nếu Wokwi đang chạy firmware cũ, hãy **Stop rồi Start** sau khi biên dịch mới. Giữ Wokwi hoạt động.

**Tùy chọn: mô phỏng A02/A03/A04** — mở Terminal thứ 4 từ `pompano-ai-main`:

```powershell
pnpm esp32:sim
```

## Thử nghiệm

1. Trên Dashboard nhấn **Kiểm thử tình huống** → chọn **Ao A01** → **Nhiệt độ cao (35°C)** → **Kích hoạt trên Wokwi ESP32**.
2. Đợi 2–5 giây: Serial Wokwi hiện `[SIM] hot`; Bridge hiển thị `T 35.0`; Dashboard chỉ số nhiệt độ lên 35°C, biểu đồ bắt đầu xuất hiện đường nhiệt độ thay đổi; thông báo nguy cơ cao và phần AI phân tích hiện tại cập nhật.
3. Với đủ lịch sử ≥10 phút, thẻ **Ước tính xu hướng 2–4 giờ** mới đưa ra số dự báo; không bịa dự báo trong vài giây đầu.
4. Thử **Môi trường bình thường** → **Kích hoạt trên Wokwi ESP32**. Sau mẫu mới (~2 giây), chỉ số trở về pH 7.8, 28°C, oxy 6.2; cảnh báo nguy hiểm **hiện tại** sẽ hết. Lịch sử biểu đồ vẫn ghi các mẫu bất thường trước đó cho đến khi ra khỏi cửa sổ thời gian.
5. Trường hợp mô phỏng **nhiệt độ thấp kéo dài 30 phút**, cần giữ trạng thái trong 30 phút thật để có bằng chứng kéo dài; không tự viết lịch sử giả lên API. Với chế độ **Chỉ xem thử trên giao diện**, có thể hiển thị chuỗi dữ liệu mô phỏng được đánh dấu rõ.

### Lỗi thường gặp

- `503 Chưa kết nối Wokwi`: chạy `pnpm wokwi:bridge`, kiểm tra `wokwi.toml` có `rfc2217ServerPort = 4000` và Wokwi đã Play.
- `404 /api/simulation`: cập nhật đủ file mới và khởi động lại `pnpm dev`.
- Màn hình còn pH 6.18 ngay cả khi chọn Bình thường: bạn có thể đang dùng firmware Wokwi **chưa biên dịch lại** hoặc đã chọn nút **Chỉ xem thử trên giao diện**. Hãy `pio run -e wokwi` và khởi động lại Wokwi; chọn **Kích hoạt trên Wokwi ESP32**.
- Không thấy dự báo 2–4 giờ trong những phút đầu: bình thường. Phần phân tích mức nguy cơ và cảnh báo vẫn hiển thị ngay. Dự báo cần đủ lịch sử.
- `EADDRINUSE:3001`: website đã được khởi động ở một Terminal khác; dùng tab đang chạy, không mở thêm server.

## Kiểm thử mã không cần Wokwi

Tại `pompano-ai-main`:

```powershell
node scripts/test-wokwi-control.mjs
node scripts/test-ui-risk.mjs
node scripts/test-demo-telemetry.mjs
```

Bài test Bridge dùng TCP giả lập để xác minh lệnh `sim hot`/`sim safe` có được gửi đến cổng Serial; **chưa thay thế việc chạy thử thực tế Wokwi trên máy bạn**. Kiểm thử toàn bộ Next.js còn cần `pnpm install` và `pnpm build` trên máy có kết nối tải dependency.
