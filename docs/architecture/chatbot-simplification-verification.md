# Kiểm tra tinh gọn chatbot — 2026-12-15

Đã áp dụng mã vào `/Users/huynh/codes/hoctap`, frontend localhost:3000 đã khởi động lại, backend đã tự tải mã mới. Đã quan sát khung Mây Mây mới trên trình duyệt thực tế: composer gọn, ảnh/mic/voice/settings; không còn X-Ray, chế độ agent hoặc timeline công cụ.

- 110 kiểm tra backend liên quan, 26 kiểm tra tích hợp trên PostgreSQL riêng, 7 kiểm tra giao diện đều qua.
- TypeScript, kiểm tra icon và production build qua.
- Chạy toàn suite: 646 qua, 324 bỏ qua; 13 lỗi có sẵn được tái hiện trên commit gốc, chưa sửa trong phạm vi chatbot.
- Thử native 9Router combo gemini bị timeout 60 giây; chưa xác nhận hiệu năng provider thực tế.
- Giữ realtime voice, dictation, ảnh và bộ nhớ cá nhân. Thay đổi Docker/native 9Router trước đó được giữ.
- Chưa hoàn tất lượt review độc lập cuối cùng.

## Giao diện và lịch sử hội thoại

Đã sửa trực tiếp checkout localhost trên nhánh main. Trang /chat-sql có cột lịch sử, tìm trong các hội thoại đã tải, phân trang và mở lại để nhắn tiếp; màn hình nhỏ và khung nổi dùng nút lịch sử. Chuyển hội thoại đồng bộ thread đang hoạt động cho text/voice. API chỉ trả hội thoại account chưa xóa của chính chủ.

Kiểm chứng: integration test_conversation_history.py qua (mở chat cũ, giữ tin nhắn, nhắn tiếp, chặn chủ khác); 7 kiểm tra giao diện, TypeScript và icon policy qua. Đã quan sát lịch sử thật trên localhost:3000/chat-sql và chọn lại đoạn chat cũ thành công.

## Sửa kết nối 9Router trên localhost

Tắt DNS MITM Antigravity còn sót qua API chính thức 9Router (backup hosts tại /tmp/maymay-hosts-before-router-fix). Combo gemini trả 503 kèm upstream 404 model không tồn tại; không thay combo của người dùng. Đặt riêng AGENT_MODEL và TUTOR_CHAT_MODEL trong .env.docker.local thành ag/gemini-3.5-flash-lite; backup env riêng tại /tmp/maymay-backend-env-before-chat-route. Backend recreate healthy. Smoke stream qua backend nhận token đầu 1.82s; gọi Agent API thực từ trình duyệt với “hi” đạt completed và lưu câu “Chào bạn! Mình có thể giúp gì cho việc học của bạn hôm nay?”. 15 kiểm tra answering/LLM qua.

## Sửa tư vấn khóa học theo ngữ cảnh

Thêm resolve_question giữ môn/lớp từ các lượt người dùng gần đây, nhận câu xác nhận và số lớp nối tiếp; câu hỏi danh mục gọi catalog.search_courses với grade/subject thật thay vì tìm nguyên câu tự nhiên. Dùng 12 dòng gần nhất cho routing, vẫn giới hạn context model theo focused_context. Không lấy khẳng định cũ của trợ lý làm bằng chứng danh mục, không lộ tên tool, không tự đổi mình–bạn sang cô–con. 39 kiểm tra answering/readonly/LLM qua; kiểm tra live Agent API Toán lớp 12 completed, liệt kê tên khóa và link khớp danh mục thật.
