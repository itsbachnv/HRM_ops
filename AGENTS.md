# Quy tắc làm việc

- Giao tiếp, tài liệu, log và thông báo với người dùng bằng tiếng Việt.
- Chỉ hỏi người dùng khi quyết định liên quan trực tiếp đến nghiệp vụ, dữ liệu hoặc quyền truy cập. Không hỏi về lựa chọn kỹ thuật đã có thể tự quyết định trong repo.
- Mặc định người dùng cho phép các thao tác kỹ thuật thông thường trong repo; không hỏi “allow/cho phép?” trước khi đọc, sửa code hoặc chạy build/test.
- Với yêu cầu tiếp tục hoặc tự triển khai tính năng, tự chọn phần tiếp theo có giá trị cao dựa trên kiến trúc và tài liệu hiện có rồi triển khai, kiểm thử; không dừng ở đề xuất và không hỏi chọn phương án kỹ thuật. Chỉ hỏi khi thiếu quyết định nghiệp vụ thiết yếu hoặc có nguy cơ ảnh hưởng dữ liệu/quyền truy cập không thể suy ra an toàn.
- Khi bắt đầu hoặc tiếp tục công việc trong repo, đọc lại `AGENTS.md` để áp dụng các quy tắc và lựa chọn đã ghi ở đây.
- Tự đọc code hiện có, xác định hướng triển khai, thực hiện đầy đủ, chạy kiểm thử phù hợp rồi mới báo kết quả.
- Không tự tiết lộ hoặc ghi secret vào source. Biến môi trường bí mật chỉ đặt trong `.env` hoặc secret của môi trường triển khai.
- Với Zalo: chỉ tích hợp qua Zalo OA Official Account và webhook chính thức. Không dùng automation bám Zalo cá nhân, không giả lập đăng nhập, không lấy cookie/tài khoản Zalo.
- Ảnh nhận qua Zalo phải khử trùng bằng SHA-256, lưu vào `vt_upload` với `source = ZALO`, đưa vào worker bóc tách hiện có và giữ cơ chế soát duyệt phiếu.
