# Bản sửa dữ liệu Wokwi HTTP 200 nhưng Dashboard trống

## Nguyên nhân
Bản trước lưu telemetry và kịch bản vào các Map thuộc `globalThis` trên server Next.js.
Trong môi trường chạy có nhiều module/runtime/worker, route POST có thể phản hồi 200
nhưng route GET và SSE dùng một Map khác nên `latest: []`, `history: {}`.

## Thay đổi
- `lib/telemetry-store.ts`: file-backed snapshot `.pompano-runtime/telemetry.json` dùng chung giữa các worker. Lưu bằng rename nguyên tử, GET nạp lại dữ liệu.
- `lib/sim-control.ts`: kịch bản lưu `.pompano-runtime/scenarios.json` để ScenarioLab và Wokwi bridge thấy cùng trạng thái.
- `app/api/telemetry/stream/route.ts`: định kỳ đọc snapshot chung mỗi giây và phát sự kiện `snapshot`, `reading`; Dashboard không còn phụ thuộc vào listener trong bộ nhớ một worker.
- `.gitignore`: loại thư mục chứa dữ liệu chạy local ra khỏi bản source.

Lưu ý: Đây là giải pháp dành cho đồ án local một máy/ổ đĩa. Nếu deploy nhiều máy hoặc nhiều container, nên dùng database/Redis và cơ chế message bus. Với nhiều request ghi đồng thời từ nhiều worker, file JSON không cung cấp giao dịch/khóa liên tiến trình.

## Các bước Windows VS Code
1. Giải nén ZIP mới vào thư mục mới, hoặc sao lưu project cũ rồi chép đè source mới. Không chép đè node_modules và `.next`.
2. Mở VS Code tại thư mục `pompano-ai-main` chứa `package.json`.
3. Terminal thứ nhất: `pnpm install --frozen-lockfile`, rồi `pnpm dev`.
4. Mở Wokwi Simulator/firmware đã biên dịch. Terminal thứ hai (tại thư mục gốc): `pnpm wokwi:bridge` (ao A01).
5. Mở Terminal thứ ba và chạy `Invoke-RestMethod http://localhost:3001/api/telemetry | ConvertTo-Json -Depth 6`.
6. Nếu Bridge báo HTTP 200 và endpoint hiển thị `latest` có A01, tải lại Dashboard. Khi kích hoạt pH thấp, quan sát Wokwi Serial, Bridge và UI.
7. Nếu cần xác minh scenario: `Invoke-RestMethod http://localhost:3001/api/sim/scenario | ConvertTo-Json -Depth 6`.

## Kiểm tra trước khi chạy
- `pnpm test:demo`
- `pnpm test:ui-risk`
- `pnpm test:integration`
- `pnpm test:wokwi`
- `pnpm build`

## Giới hạn kiểm chứng
Đã chạy thành công các bộ test Node JS/TS tích hợp trong môi trường kiểm thử. Chưa chạy build Next.js đầy đủ do không có thư viện npm được cài trong môi trường này; chưa kết nối Wokwi trên máy người dùng.
