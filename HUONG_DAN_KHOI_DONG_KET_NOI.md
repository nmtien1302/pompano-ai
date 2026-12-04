# Khắc phục 3 Terminal: Web 3001, Wokwi Serial 4000, API telemetry

## Lỗi được quan sát từ log ngày 24/10/2026

1. `pnpm install --frozen-lockfile` báo Done => **đã thành công**, không cần cài lại.
2. `pnpm dev` báo Ready, đã trả GET `/api/sim/scenario` HTTP 200 => **đã chạy ở thời điểm đó**. Terminal khác báo `Unable to connect to remote server` => **API không truy cập được vào thời điểm kiểm tra**, chưa đủ bằng chứng để khẳng định nguyên nhân (process dừng, port binding, hostname IPv6).
3. `Wokwi TCP port 4000 disconnected` => Wokwi chưa mở RFC2217 cổng 4000, Wokwi bị pause/đóng, hoặc cổng xung đột. `wokwi.toml` đã có `rfc2217ServerPort = 4000`, nhưng không tự tạo cổng cho đến khi Wokwi Simulator chạy.
4. `Poll failed: fetch failed` => bridge không tiếp cận được API, nên không nhận được kịch bản mới.

## Bản sửa hiện tại

- `scripts/wokwi-bridge.mjs`: mặc định gọi API qua **127.0.0.1** (tránh `localhost` bị phân giải `::1` trên Windows), tách lỗi API và lỗi Wokwi, thông báo trạng thái khi hồi phục, giảm spam khi retry, đọc control byte RFC2217/Telnet ngay cả khi byte nhận không trọn trong một TCP chunk.
- `scripts/virtual-esp32.mjs`: sử dụng địa chỉ IPv4 cùng chuẩn; vẫn không tự sinh sự cố.
- `scripts/doctor.mjs`: `pnpm doctor` kiểm tra đường dẫn build, TCP Wokwi 4000, TCP API 3001, API GET telemetry/scenario. `pnpm doctor:api` có thêm test POST rồi GET bằng một mẫu SIM-Z99 và chủ động dọn mẫu Z99; KHÔNG làm thay đổi A01–A04. `pnpm doctor:node` dùng nếu chỉ chạy Node Simulator.
- `scripts/test-connectivity.mjs`: test công cụ chẩn đoán và thông báo lỗi khi API/Wokwi offline. `scripts/test-wokwi-control.mjs`: kiểm tra phản hồi RFC2217 negotiation.

## Cách khởi động trên Windows (PowerShell trong VS Code)

**Quan trọng: chạy các lệnh `pnpm` từ thư mục `pompano-ai-main` có `package.json`, KHÔNG mở Terminal mặc định tại `firmware/esp32_pompano`.** Trước mỗi Terminal, chạy:

```powershell
cd "D:\TEC\Pompano_AIoT_Sua_Loi_Ket_Noi_Wokwi\pompano-ai-main"
```

Thay đường dẫn bằng đúng nơi giải nén ZIP. Nếu bạn đang ở `firmware\esp32_pompano`, dùng `cd ..\..` để về thư mục gốc.

### Terminal 1 — Next.js API

```powershell
pnpm install --frozen-lockfile
pnpm dev
```

Đợi `Ready`. **Không nhấn Ctrl+C, không đóng Terminal 1**. Sau đó mở trên máy này: `http://127.0.0.1:3001`.

### Terminal 2 — Xác định web API có sống không

```powershell
pnpm doctor --mode api
pnpm doctor:api
```

- Nếu `[FAIL] Server TCP ... ECONNREFUSED`: Terminal 1 không còn nghe trên 3001. Kiểm tra `Get-NetTCPConnection -LocalPort 3001 -State Listen -ErrorAction SilentlyContinue` và Terminal 1 có lỗi/thoát không.
- Nếu web mở qua `localhost` nhưng doctor 127.0.0.1 lỗi: chạy `Get-NetTCPConnection -LocalPort 3001 -State Listen` xem Next lắng nghe ở địa chỉ nào, hoặc chạy lại `pnpm dev` ở project root.
- Nếu `GET /api/telemetry` OK nhưng 0 ao: đây là điều **bình thường trước khi thiết bị bắt đầu gửi**.
- Nếu `pnpm doctor:api` PASS và thấy SIM-Z99 trong GET, API + cache telemetry hoạt động độc lập với ESP32; mẫu được dọn ngay sau khi kiểm tra.

### Biên dịch và khởi động Wokwi A01

Trong VS Code, mở **riêng thư mục `firmware/esp32_pompano`** làm workspace firmware khi build Wokwi. Mở Terminal trong thư mục firmware:

```powershell
pio run -e wokwi
```

Đảm bảo `.pio/build/wokwi/firmware.bin` và `.elf` đã tạo. Sau đó Ctrl+Shift+P → **Wokwi: Start Simulator** và **giữ tab mô phỏng hiển thị** (Wokwi có thể pause khi tab bị ẩn). Không nhầm với trang Wokwi trên trình duyệt: ở đây cần Wokwi extension trong VS Code có `wokwi.toml`/`diagram.json`.

Kiểm tra cổng:

```powershell
Test-NetConnection 127.0.0.1 -Port 4000
```

`TcpTestSucceeded : True` mới là có TCP serial. Nếu `False` dù đã mở Wokwi, kiểm tra `wokwi.toml`, đường dẫn workspace, VS Code Output → Wokwi, và xem cổng 4000 có bị chương trình khác chiếm hay không.

### Terminal 3 — Wokwi Bridge (chạy tại project root)

```powershell
pnpm wokwi:bridge
```

Thông báo chuẩn khi thành công:

```text
[API OK] http://127.0.0.1:3001/api/sim/scenario
[WOKWI CONNECTED] 127.0.0.1:4000 (RFC2217)
[Scenario -> Wokwi A01] simoff
[Wokwi -> Telemetry] A01: HTTP 200
```

Sau khi có kết nối, chạy `pnpm doctor` ở Terminal chẩn đoán. Thử Dashboard → Ao A01 → pH thấp → Kích hoạt, quan sát:

1. Bridge in `[Scenario -> Wokwi A01] sim 6.18 ...`.
2. Firmware in `[SIM] ...` và dòng `TLM {...}`.
3. Bridge in `[Wokwi -> Telemetry] A01: HTTP 200`.
4. `Invoke-RestMethod http://127.0.0.1:3001/api/telemetry | ConvertTo-Json -Depth 6` có `SIM-A01`, `ph=6.18`; Dashboard cập nhật cảnh báo.

Nếu **chỉ có bước 4 mà bước 1–3 không có**, chưa đủ kết luận có dữ liệu từ Wokwi thực. Không sử dụng nút fallback giao diện khi muốn nghiệm thu tầng thiết bị.

## Lớp A để khoanh vùng lỗi, không cần Wokwi

Chỉ chạy sau khi Terminal 1 hoạt động:

```powershell
pnpm esp32:sim
pnpm doctor:node
```

Node Simulator tạo dữ liệu A02–A04; nếu A02–A04 hiện lên nhưng A01 không có, lỗi nhiều khả năng nằm ở mạch Wokwi/Serial Bridge thay vì telemetry API.

## Không nên làm

- Không chạy `pnpm esp32:sim --ponds A01` đồng thời với `pnpm wokwi:bridge`, tránh 2 nguồn ghi A01.
- Không coi việc Wokwi hiển thị `HTTP 200` trong Serial firmware là bằng chứng API đã nhận. Khi `SIMULATION=1`, firmware in HTTP 200 đại diện cho việc phát qua Serial; cần thấy `[Wokwi -> Telemetry] ... HTTP 200` và GET API có dữ liệu.
- Không mở Next.js với `pnpm start` nếu chưa `pnpm build`.
- Không thêm dữ liệu lỗi ngẫu nhiên hoặc chuyển lại kiểm thử mock UI.

## Bộ test kỹ thuật

```powershell
pnpm test:connectivity
pnpm test:wokwi
pnpm test:demo
pnpm test:ui-risk
pnpm test:integration
pnpm build
```

Các test Node/API chạy với fixture giả lập, không chứng minh phiên Wokwi thật của bạn đã chạy. `pnpm build` cần đủ dependencies trong môi trường của bạn.
