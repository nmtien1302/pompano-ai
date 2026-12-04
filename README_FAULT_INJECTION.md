> **Vấn đề kết nối API 3001 / Wokwi 4000?** Xem [HUONG_DAN_KHOI_DONG_KET_NOI.md](HUONG_DAN_KHOI_DONG_KET_NOI.md); chạy `pnpm doctor` và `pnpm doctor:api`. Mặc định bridge dùng địa chỉ IPv4 `http://127.0.0.1:3001`.

# Pompano AIoT — Fault Injection tại tầng thiết bị

## Cấu trúc và nguyên tắc

Ứng dụng Next.js giữ nguyên dữ liệu, màn hình và firmware gốc. Bản triển khai này đã **gộp ZIP vá 14 file người dùng cung cấp vào ZIP dự án đầy đủ hơn từ các lần bàn giao trước**; không phải dữ liệu lấy từ một dự án khác. Không thay thế dữ liệu người dùng trong `localStorage`.

**Chuỗi chạy:** ScenarioLab → POST `/api/sim/scenario` → (A) `virtual-esp32.mjs` hoặc (B) `wokwi-bridge.mjs` → POST `/api/telemetry` → `parseReading` → `telemetry-store` → SSE `/api/telemetry/stream` → useTelemetry → pondIssues/IssueWatcher → Dashboard/AI.

- Không có random fault, random dropout, auto-inject sự cố. Thiết bị ảo phát **pH 7.8, nhiệt độ 28°C, oxy 6.2 mg/L** nếu người dùng chưa yêu cầu kịch bản. Dữ liệu các cảm biến ảo có thể ổn định hoàn toàn, không cần jitter.
- pH thấp/cao, nóng, lạnh, thiếu oxy, combined, custom phát giá trị tương ứng **chỉ khi đã kích hoạt**.
- `offline`: thiết bị ảo **không POST**, hệ thống tính mất kết nối khi mẫu cuối cũ >= 15 giây (cần gửi ít nhất 1 mẫu bình thường trước đó).
- `invalid`: thiết bị **có POST** payload sai, backend trả 400 và không ghi vào timeseries. Nếu không có mẫu hợp lệ, offline có thể hiện sau 15 giây; điều này khác với một nhãn lỗi cảm biến riêng biệt.
- `cold`: API dev-only `/api/sim/backfill` thêm 360 mẫu quá khứ 30 phút, còn dữ liệu hiện tại vẫn từ thiết bị ảo. Backfill là công cụ kiểm thử có kiểm soát, **không phải 30 phút đã quan sát thực tế**.
- `recovery` hoặc `safe`: phát lại thông số an toàn; `DELETE /api/sim/scenario` đưa điều khiển về mặc định, không có sự cố tự phát sinh.

## Khởi chạy

Yêu cầu Node.js 20+, pnpm, PlatformIO + Wokwi nếu dùng firmware. Chạy các lệnh ở **thư mục `pompano-ai-main`**.

```powershell
pnpm install --frozen-lockfile
pnpm dev
```

Chọn một trong hai cách. Lớp A (thiết bị ảo Node, mặc định A02, A03, A04):

```powershell
pnpm esp32:sim
```

Lớp B (Wokwi A01): bật phiên mô phỏng firmware `firmware/esp32_pompano`, serial TCP localhost port 4000, sau đó:

```powershell
pnpm wokwi:bridge
```

Đừng chạy **hai nguồn telemetry** cho **cùng một ao**, nếu không mẫu từ các thiết bị có thể ghi đè. Có thể chạy A01 Wokwi song song với A02–A04 Node. Port server 3001; A không cần control port 4002 và B không cần control port 4001. Nếu firmware Wokwi chạy dạng mô phỏng, **chỉ bridge được đẩy HTTP telemetry**, firmware gửi JSON qua Serial, tránh gửi gấp đôi.

## Tác vụ mẫu từ API (development-only)

```powershell
# pH thấp trên A02
Invoke-RestMethod http://localhost:3001/api/sim/scenario -Method POST -ContentType 'application/json' -Body '{"pondId":"A02","scenario":"ph-low"}'
# Trạng thái đang kích hoạt
Invoke-RestMethod http://localhost:3001/api/sim/scenario
# Nạp 30 phút dữ liệu lạnh (bật cold trước)
Invoke-RestMethod http://localhost:3001/api/sim/scenario -Method POST -ContentType 'application/json' -Body '{"pondId":"A02","scenario":"cold"}'
Invoke-RestMethod http://localhost:3001/api/sim/backfill -Method POST -ContentType 'application/json' -Body '{"pondId":"A02"}'
# Đặt lại ao A02 về mặc định (thiết bị ảo vẫn gửi số an toàn)
Invoke-RestMethod http://localhost:3001/api/sim/scenario -Method DELETE -ContentType 'application/json' -Body '{"pondId":"A02"}'
```

`GET/POST/DELETE /api/sim/scenario`, `POST /api/sim/backfill`, `DELETE /api/sim/telemetry` chỉ hoạt động trong Next.js development. POST/DELETE chặn Origin khác host; có thể đặt `SIM_CONTROL_TOKEN` cho quyền hạn API/máy, nhưng khi đó giao diện web cần proxy xác thực riêng (không công khai token trong JavaScript). Đừng public môi trường development ra Internet. `DEVICE_TOKEN` là key riêng cho ingestion thiết bị.

### Serial firmware

- `sim 7.8 28 6.2`: tự nhập các số đo từ Serial Wokwi;
- `simoff`: đưa Wokwi về thông số an toàn;
- `simdown`: ngừng phát TLM đến bridge;
- `sim hot`, `sim offline`, `sim invalid` và tên preset khác: tương thích lệnh cũ.

## Dữ liệu & cảnh báo

`Reading.simulated === true` và `deviceId=SIM-Axx` xác định mẫu kiểm thử. IssueWatcher vẫn tạo thông báo từ telemetry giả lập có nhãn `[MÔ PHỎNG]` trong trang Cảnh báo/Thông báo. Khi chuyển mode thật ↔ SIM, chuỗi history không trộn, tránh làm lệch dự báo. `DELETE /api/sim/telemetry` làm sạch dữ liệu SIM trong bộ nhớ backend; nút xóa trên banner cũng xóa thông báo SIM trong trình duyệt đang thao tác. Thông báo nằm trong localStorage **theo từng trình duyệt**; muốn xóa trên các máy khác phải xóa tại chính các máy đó. Lịch sử hoạt động liên quan vẫn được giữ lại như nhật ký thao tác.

**Quan trọng:** Nếu Wokwi hoặc thiết bị Node vẫn chạy, telemetry `SIM-` là nguồn trực tiếp, vì vậy banner "ĐANG KIỂM THỬ" vẫn xuất hiện sau `DELETE /api/sim/scenario`. Điều này chính xác theo yêu cầu nhận diện theo deviceId/simulated. Để trở lại cảm biến vật lý, dừng bridge và simulator, sau đó để ESP32 vật lý POST mới. Để thật sự xóa hết dữ liệu SIM phải tạm dừng thiết bị giả lập trước khi nhấn nút xóa.

Nếu chưa bật simulator, nút ScenarioLab có thể **chủ động chọn** phương án dự phòng "Xem trước giao diện". Đây là UI-only, dữ liệu không ghi vào server và không tạo cảnh báo lưu trữ. Chế độ này không phải nghiệm thu đường ống IoT.

## Kiểm thử

```powershell
pnpm test:demo
pnpm test:ui-risk
pnpm test:integration
pnpm test:wokwi
pnpm build
```

Các bài kiểm tra integration dùng một backend giả lập độc lập để kiểm tra request, schema, state và serial forwarding; firmware/Wokwi thực tế cần chạy riêng trên máy có PlatformIO + phiên Wokwi. `pnpm build` cần cài đầy đủ dependencies. Tập tin `BAO_CAO_KIEM_THU.md` ghi lại kết quả chạy được trong môi trường bàn giao này.
