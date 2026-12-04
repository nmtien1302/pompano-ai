# Pompano AIoT — Fault Injection bản hoàn thiện

Đọc `README_FAULT_INJECTION.md` trong thư mục gốc để xem cách chạy, hai lớp simulator, backfill, kiểm thử và lưu ý không trộn dữ liệu thật/mô phỏng.

* Kịch bản chỉ do người dùng bật qua `/api/sim/scenario` (development-only). Mặc định cảm biến ảo phát pH 7.8, 28 °C và DO 6.2 mg/L.
* Dữ liệu không còn sinh âm thầm trên UI. Fallback chỉ chạy khi bạn chọn nút xem trước thủ công lúc thiếu thiết bị.
* Offline: 15 giây không có POST. Invalid: HTTP 400 từ validator. Cold: 30 phút dữ liệu kiểm thử riêng.
* Nhãn SIM- và trường `simulated` giữ thông báo mô phỏng tách biệt với cảm biến thật.
