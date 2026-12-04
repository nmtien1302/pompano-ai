# Báo cáo vá lỗi kết nối Pompano AIoT — 24/10/2026

## Đánh giá dựa trên log người dùng
- `pnpm install --frozen-lockfile`: THÀNH CÔNG.
- `pnpm dev`: đã báo Ready và có GET 200. Kết nối ở một thời điểm sau đó thất bại; chưa thể khẳng định Next.js dừng hay lỗi IPv4/IPv6 nếu chưa kiểm tra port đang listen trên máy người dùng.
- Wokwi TCP 4000: từ log, Bridge CHƯA KẾT NỐI ĐƯỢC. Đây là điều kiện cần trước khi điều khiển firmware qua Serial.
- Bridge poll scenario API: thất bại `fetch failed`, vì vậy ScenarioLab không chuyển được kịch bản mới xuống Wokwi.

## Các thay đổi trong mã nguồn
1. `scripts/wokwi-bridge.mjs`: mặc định IPv4 `http://127.0.0.1:3001`, hỗ trợ lựa chọn `--base/--port/--host`, tách tình trạng API/TCP/Wokwi, thông báo khi phục hồi, giảm log lỗi lặp lại, parser RFC2217/Telnet stateful để dữ liệu Serial có thể đến qua TCP chunk bị chia nhỏ.
2. `scripts/virtual-esp32.mjs`: mặc định IPv4 tương tự và hướng dẫn chẩn đoán khi API không hoạt động.
3. `scripts/doctor.mjs`: chẩn đoán root project, TCP 3001, telemetry/scenario GET, firmware `.bin/.elf`, TCP 4000; tùy chọn POST→GET→DELETE SIM-Z99, không xóa các ao thật.
4. `scripts/test-connectivity.mjs`: test bộ chẩn đoán qua server giả lập, trường hợp mất API/Wokwi và chống spam log.
5. `scripts/test-wokwi-control.mjs`: bổ sung mô phỏng Telnet RFC2217 negotiation bị chia thành 2 TCP packet.
6. `package.json`: `doctor`, `doctor:api`, `doctor:node`, `test:connectivity`.
7. `HUONG_DAN_KHOI_DONG_KET_NOI.md`: thứ tự Terminal và các lệnh PowerShell kiểm tra thực tế.

## Kết quả chạy trong môi trường sửa lỗi
- `node --check`: PASS 5 file JS cập nhật.
- `node scripts/test-connectivity.mjs`: PASS.
- `node scripts/test-wokwi-control.mjs`: PASS.
- `node scripts/test-demo-telemetry.mjs`: PASS 13 tình huống.
- `node scripts/test-ui-risk.mjs`: PASS 12/12.
- `node scripts/test-integration.mjs`: PASS test API + SSE + telemetry store, simulator Node normal/hot/invalid/offline/recovery (test dùng TypeScript được cài sẵn toàn cục trong môi trường phát triển).
- `pnpm build`: **chưa chạy** được vì runtime sửa lỗi không có các package Next.js/React trong node_modules. Lỗi `tsc` riêng lẻ trong môi trường này do thiếu dependencies, không phải là bằng chứng ứng dụng Windows build thất bại.
- Firmware/Wokwi thật trên máy người dùng: **chưa được chạy**; test TCP fixture không tương đương việc firmware chạy đúng trên Wokwi Extension. Người dùng cần biên dịch và chạy Wokwi sau khi giải nén.

## Điều cần xác minh ở máy Windows người dùng
- Terminal Next.js phải GIỮ MỞ và GET `http://127.0.0.1:3001/api/telemetry` phải hoạt động.
- `pnpm doctor:api` phải PASS riêng POST→GET.
- Firmware `.pio/build/wokwi/firmware.bin` và `.elf` phải được tạo, Wokwi Simulator chạy, cổng 4000 mở.
- Bridge in `[API OK]`, `[WOKWI CONNECTED]`, `[Scenario -> Wokwi A01]`, `[Wokwi -> Telemetry] A01: HTTP 200`.
- API GET phải chứa SIM-A01 và Dashboard nhận cùng dữ liệu.

**Chú ý:** Không bật fallback UI khi nghiệm thu Fault Injection. Các tình huống lỗi vẫn do người dùng kích hoạt thủ công.
