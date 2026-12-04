# Báo cáo bàn giao và kiểm thử — Pompano AIoT

**Ngày:** 23/10/2026  
**Nguồn:** Bản ZIP vá 14 file người dùng vừa gửi + ZIP mã nguồn đầy đủ Pompano AIoT đã lưu trong Library (có telemetry routes, simulator, bridge, firmware). File DOCX `Huong di tham khao.docx` được đối chiếu theo các mục kỹ thuật.

## 1. Thay đổi kiến trúc

| File | Điều chỉnh |
| --- | --- |
| `app/api/sim/scenario/route.ts`, `lib/sim-control.ts` | GET/POST/DELETE; validate whitelist preset, trạng thái Map theo ao, dev-only và Origin guard |
| `app/api/sim/backfill/route.ts` | Dev-only, 360 mẫu lịch sử 30 phút, xác nhận kịch bản cold và schema, phát SSE snapshot |
| `app/api/sim/telemetry/route.ts` | DELETE dữ liệu giả lập đã lưu, không động vào dữ liệu cảm biến vật lý |
| `scripts/virtual-esp32.mjs` | Poll API, mặc định giá trị an toàn, không sinh lỗi ngẫu nhiên, offline dừng POST, invalid POST sai/HTTP 400 |
| `scripts/wokwi-bridge.mjs` | Poll API, chuyển thành `sim <ph> <temp> <do>`, `simoff`, `simdown`, chuyển TLM Serial thành POST telemetry và gắn SIM-* |
| `firmware/esp32_pompano/src/main.cpp` | Lệnh sim số, simoff, simdown; Wokwi phát TLM với `simulated=true`, chỉ bridge POST (tránh ghi kép), invalid xuất JSON lỗi có chủ ý |
| `lib/telemetry.ts`, `lib/telemetry-store.ts`, `/api/telemetry/stream` | Validate số chặt, 15s offline, nhãn simulated, phân tách chuỗi real/SIM, backfill, SSE snapshot |
| `lib/use-telemetry.tsx`, `app/_components/risk-banner.tsx` | Điều khiển ScenarioLab qua API, nhận SSE, banner nguồn SIM, fallback chỉ được người dùng chủ động chọn nếu thiếu simulator |
| `app/page.tsx`, `lib/farm-store.tsx`, `app/_components/pages-monitor.tsx`, `shell.tsx` | IssueWatcher xử lý dữ liệu SIM thật, thông báo gắn `[MÔ PHỎNG]`, dọn SIM qua UI; đổi dữ liệu mẫu nghiệp vụ thành deterministic, không tự tạo cảnh báo nghiệp vụ |
| `app/_components/dashboard.tsx`, `app/_components/ai-page.tsx` | Cho phép dự báo trên pipeline SIM, gắn nhãn dữ liệu nguồn mô phỏng |
| `app/api/simulation/route.ts` | Route cũ tương thích POST qua route scenario mới, loại bỏ control port 4001/4002 |

## 2. Rà soát sinh sự cố ngẫu nhiên

- Không còn `Math.random()` trong `app/`, `lib/`, `scripts/`, `firmware/`. Dữ liệu mặc định của simulator là pH 7.8, nhiệt độ 28°C, DO 6.2 mg/L, không dao động qua ngưỡng.
- Đã bỏ `Math.random()` dùng tạo feedLog/healthLog mặc định, không tạo trạng thái sức khỏe `watch` ngầm cho A02. ID nghiệp vụ sử dụng `crypto.randomUUID()` (chỉ dùng cho định danh, không phải lỗi cảm biến).
- `tools/train_model.py` vẫn sử dụng RNG cho **tạo dữ liệu huấn luyện ngoại tuyến**; chương trình này không phải luồng chạy web/thiết bị và không sinh cảnh báo thực.
- `makeDemoReadings()` chỉ còn làm fallback UI **khi người dùng chọn rõ**, không tự kích hoạt hoặc gửi telemetry.

## 3. Kết quả kiểm thử trong môi trường bàn giao

| Kiểm tra | Trạng thái |
| --- | --- |
| `node scripts/test-demo-telemetry.mjs` | **PASS 13/13** preset và validate fallback |
| `node scripts/test-ui-risk.mjs` | **PASS 12/12** quy tắc rủi ro (ngưỡng offline đã cập nhật) |
| `node scripts/test-integration.mjs` | **PASS** scenario GET/POST/DELETE, HTTP 400 invalid, 360 mẫu backfill, SSE snapshot/reading, Issue.simulated, xóa dữ liệu SIM, Node simulator safe/hot/invalid/offline/recovery |
| `node scripts/test-wokwi-control.mjs` | **PASS** serial TCP mock: simoff, hot, invalid, simdown, restore; telemetry forwards qua API |
| `node --check scripts/*.mjs` | **PASS** cú pháp ECMAScript |
| TypeScript/TSX `transpileModule` toàn bộ app/lib/components | **PASS** 0 lỗi cú pháp |
| `pnpm build` / `next build` | **CHƯA KIỂM CHỨNG**: không có `node_modules`, Corepack không tải được pnpm (`EAI_AGAIN registry.npmjs.org`) nên không thể xác nhận build Next.js. Đã kiểm tra logic TypeScript riêng và sửa lỗi type cụ thể ở `issueKey`. |
| Firmware Wokwi/PlatformIO trên board thực | **CHƯA KIỂM CHỨNG**: môi trường không có `pio` và phiên Wokwi; chỉ kiểm thử protocol bridge bằng TCP giả lập. |

**Giới hạn:** Chưa được chạy browser Next.js và firmware Wokwi end-to-end cùng lúc trong môi trường này. Các bài kiểm tra HTTP route TypeScript được nạp bằng TypeScript transpile và gọi trực tiếp handler; kiểm thử thiết bị/bridge dùng backend HTTP mock để kiểm tra protocol. Đây là kiểm thử chức năng thành phần/tích hợp có điều khiển, **không phải xác nhận build sản phẩm**. Để nghiệm thu cuối cùng trên máy Windows có Internet cần chạy `pnpm install --frozen-lockfile`, `pnpm build`, `pnpm dev`, `pnpm esp32:sim`, và `pnpm wokwi:bridge` cùng phiên Wokwi thật.

## 4. Lưu ý triển khai

Chế độ bình thường của **thiết bị mô phỏng** vẫn là nguồn dữ liệu **mô phỏng**, do đó banner `ĐANG KIỂM THỬ` vẫn chính xác ngay khi không có kịch bản lỗi đang active. Dừng simulator/bridge để không bị ghi lại dữ liệu SIM sau thao tác xóa. `clearSimulatedNotices` chỉ xóa thông báo từ localStorage của trình duyệt hiện tại. Dữ liệu server Map/in-memory và cache telemetry không bền sau restart; không dùng như backend production.
