# Danh sách phê duyệt: tinh gọn chatbot Mây Mây

Trạng thái: đã duyệt các mục 1–10 qua xác nhận “oke”; giữ voice và bộ nhớ cá nhân (mục 11–12). Ngày rà soát: 2026-12-15.
Triển khai trên nhánh `codex/chatbot-simplify`; kết quả kiểm tra tại `chatbot-simplification-verification.md`.
Phần hiện trạng bên dưới ghi nhận trước khi thay đổi.

## Phạm vi và mục tiêu

Áp dụng cho trợ lý trong màn hình học, trang chat riêng `/chat-sql` và khung chat nổi.
Ưu tiên hỏi đáp học tập, phản hồi rõ ràng, có nguồn khi hỏi nội dung bài, ít thao tác và ít lời gọi model.

Phần hỏi đáp/bình luận giữa học viên và giảng viên trong tab bài học là tính năng riêng,
không nằm trong danh sách xóa chatbot AI này.

## Hiện trạng đã đối chiếu

- Trang chat riêng xuất lại chính `assistant/account-panel.tsx`. Trợ lý nổi và trang học
  cũng dùng `LearningAgentProvider` ở root. Cần tinh gọn một hệ thống dùng chung.
- Root vẫn có thể hiện khung chat nổi khi người dùng đang ở trang chat riêng;
  mỗi `AccountAssistantPanel` tự giữ danh sách tin nhắn và thread trong state cục bộ.
- Registry native khai báo 54 công cụ; tập công cụ thực tế phụ thuộc quyền và ngữ cảnh phiên.
  Ngoài hỏi bài còn có DOM click/fill, Bash, sửa code, thao tác quiz, hoàn thành bài,
  API gateway, GitHub, bộ nhớ và MCP bên ngoài.
- Runtime gọi model với `stream_override=False`, đợi JSON hoàn chỉnh rồi mới phát
  `message.delta` khi hoàn tất. SSE sự kiện công cụ hiện có không đồng nghĩa với stream văn bản từ model.
- Dev đang đặt thời hạn run 240 giây, timeout model 90 giây, số vòng 6 và số tool 12.
  Tuy nhiên runtime dùng `itertools.count()` và không tham chiếu hai biến giới hạn số vòng/tool.
  Vẫn có deadline, giới hạn token và cơ chế phát hiện lặp; đây không phải run vô hạn thời gian.
- Mỗi lần dựng lại context đều lấy thêm dữ liệu điều hướng/tài khoản, trạng thái GitHub,
  metadata ảnh, hội thoại và bộ nhớ; context được dựng lại sau mỗi nhóm tool.
- Nút nguồn trong panel chung chưa chuyển `timestamp_seconds` sang hành vi tua video.
- API Chat SQL cũ đã bị chặn bằng HTTP 410, nhưng phần triển khai cũ vẫn còn trong repo.
  `ScopeSelector` và `FloatingChatButton` cũ chưa tìm thấy caller trong mã ứng dụng.

## Chức năng lõi đề xuất giữ

- Hỏi đáp văn bản, giải thích từng bước và ví dụ theo yêu cầu.
- Trong bài học: đọc đúng bài/khóa có quyền truy cập, đoạn video đang học, code hoặc câu hỏi
  đang hiển thị để giải thích. Đọc nội dung học tập không đòi hỏi quyền sửa hoặc làm bài thay.
- Nguồn tham khảo có kiểm chứng; mở đúng bài và đoạn video; báo thiếu tài liệu khi chưa có nguồn.
- Ngoài bài học: hỏi kiến thức chung, tìm khóa học và xem tiến độ của chính tài khoản qua truy vấn cố định.
- Lịch sử chat, đoạn chat mới, ảnh bài tập, mic nhập văn bản, nút dừng, giữ bản nháp và thử lại có kiểm soát.
- Quyền truy cập bài học/tài khoản, kiểm tra nguồn, giới hạn chi phí/tài nguyên và log lỗi cần vận hành.

## Danh sách cần duyệt

| Mã | Đề xuất cụ thể | Kết quả/đánh đổi |
| --- | --- | --- |
| 1 | Bỏ X-Ray, ghim phần tử, Telekinesis và toàn bộ điều khiển DOM tổng quát: snapshot/click/fill/scroll/highlight/navigation bằng model. Link bài học và nút nguồn vẫn là thao tác trực tiếp của người dùng. | Chat tập trung trả lời; không còn tự bấm hoặc điều hướng trang thay người dùng. |
| 2 | Bỏ AI sửa/hoàn tác code, Bash, tự chạy test, chọn đáp án quiz và đánh dấu hoàn thành bài. Giữ quyền đọc code/câu hỏi/kết quả thật để hướng dẫn. | Học viên tự làm và tự nộp bài; chatbot vẫn giải thích lỗi và gợi ý cách giải. Các tính năng editor/quiz chạy thủ công của website giữ nguyên. |
| 3 | Bỏ kết nối repo GitHub của trợ lý, MCP web/GitHub, API gateway tổng quát và SQL do model tự sinh. Tiến độ/khóa học dùng truy vấn nghiệp vụ cố định theo tài khoản. | Không còn nhờ chatbot đọc repo hoặc duyệt web. Đăng nhập GitHub thuộc hệ thống tài khoản, không bị gỡ cùng kết nối repo. |
| 4 | Bỏ bộ chọn AutoPilot/Hỏi trước/Plan, slash command kỹ thuật, timeline tool và bảng ngữ cảnh kỹ thuật ở giao diện học viên. Chỉ hiện đang tìm tài liệu/đang trả lời/lỗi/dừng. | Bỏ giao diện agent vận hành. Giữ log chẩn đoán ở backend; không bỏ cơ chế kiểm tra quyền và nguồn. |
| 5 | Bỏ tự xếp hàng rồi gửi tin kế tiếp và lịch sử prompt kiểu terminal bằng phím lên/xuống. Khi đang trả lời, người dùng vẫn soạn nháp, dừng hoặc gửi khi lượt trước xong. | Không tự gửi tiếp nội dung chưa được xem lại; thao tác soạn thảo nhất quán. |
| 6 | Dọn triển khai Chat SQL đã nghỉ, component chat nổi cũ, scope selector không còn caller, kiểu dữ liệu và nhánh code chỉ phục vụ các mục đã duyệt bỏ. | Xóa cả phần thực thi, đăng ký tool, cấu hình và test hết hiệu lực; giữ stub 410 cho API SQL cũ nếu còn cần tương thích. Không xóa lịch sử chat hoặc dữ liệu người dùng. |
| 7 | Tách luồng hỏi đáp trực tiếp khỏi planner/tool loop. Chat thường hướng tới một lần gọi model; hỏi bài lấy đoạn liên quan trước rồi trả lời. Stream văn bản thật khi provider hỗ trợ; ảnh có thể dùng phản hồi nguyên khối. | Giảm số lượt model và thời gian chờ thấy nội dung. Cần đo trước/sau; chưa có cam kết tốc độ từ lần rà soát này. |
| 8 | Chỉ lấy ngữ cảnh liên quan câu hỏi. Cache dữ liệu bài đã xác minh; không tải danh mục điều hướng/GitHub/bộ nhớ/ảnh cũ cho mọi lượt. Gỡ listener/provider nền thuộc tính năng đã bỏ, giữ lazy-load panel hiện có. | Giảm truy vấn DB, token và công việc nền. Cache luôn gắn quyền sở hữu và phiên bản nội dung. |
| 9 | Áp dụng giới hạn có hiệu lực ở runtime. Đề xuất ban đầu: văn bản tối đa 60 giây/run, 2 lần gọi model và 4 lượt đọc dữ liệu; ảnh tối đa 90 giây. Không tự thử lại route model hỏng liên tục. | Dừng có thông báo và nút thử lại; không treo nhiều vòng. Các mức này là đề xuất cần duyệt và kiểm chứng với provider thật. |
| 10 | Đồng bộ state hội thoại giữa các điểm mở; ẩn khung nổi khi đang ở trang chat riêng; hiện tên bài/phạm vi hiện tại; sửa nguồn tới đúng đoạn video. Thống nhất tên “Mây Mây”, khung nhập vừa màn hình điện thoại. | Một hội thoại không hiện hai khung gửi tin lệch nhau. Đổi bài không làm lẫn ngữ cảnh hay mất bản nháp. |
| 11 | Đề nghị bỏ cuộc gọi AI realtime và toàn bộ cài đặt giọng/tốc độ/ngưỡng mic của cuộc gọi ở phiên bản tinh gọn. Giữ mic nhập văn bản và ảnh bài tập. | Bỏ khả năng nói chuyện hai chiều liên tục. Đây là lựa chọn sản phẩm riêng; cần chủ dự án xác nhận rõ. |
| 12 | Đề nghị ngừng tự động tạo bộ nhớ cá nhân dài hạn và các lời gọi model nền chỉ để quản lý bộ nhớ. Giữ lịch sử hội thoại và ngữ cảnh gần; chỉ tóm tắt thread dài khi cần. | Giảm độ phức tạp và lời gọi AI nền. Có thể kém nhớ sở thích giữa các cuộc chat. Dữ liệu bộ nhớ đã lưu được bảo toàn; xóa dữ liệu cũ cần quyết định riêng. |

Khuyến nghị: duyệt 1–10 cho chatbot hỏi đáp gọn. Chọn riêng 11 và 12 vì chúng thay đổi
khả năng voice và ghi nhớ giữa các hội thoại.

## Thứ tự thực hiện sau khi duyệt

1. Ghi nhận chính xác các mã được duyệt và chụp mốc đo hiện trạng: thời gian có chữ đầu tiên,
   tổng thời gian, số lần gọi model/tool, token và số request frontend.
2. Bỏ tool/endpoint/UI thuộc phạm vi được duyệt; cập nhật mô tả năng lực của chatbot cùng lúc.
3. Thực hiện luồng hỏi đáp gọn, truy xuất bài học và streaming; giới hạn runtime thực sự.
4. Đồng bộ hội thoại, nguồn bài học, draft/stop/retry và bố cục mobile.
5. Dọn mã cũ, cấu hình, tài liệu và test tương ứng; đối chiếu kết quả trước/sau.

## Điều kiện nghiệm thu

- Chat ngoài bài học, hỏi bài có nguồn và hỏi tiếp đều trả lời đúng phạm vi.
- Câu hỏi không liên quan bài học không tự đi tìm tài liệu bài đang mở.
- Code/quiz chỉ được dùng để hướng dẫn; không lộ đáp án ẩn hoặc tự nộp/hoàn thành bài.
- Nguồn mở đúng bài và đúng mốc video nếu có; không tạo nguồn hoặc thời gian giả.
- Ảnh bài tập và mic nhập chữ vẫn hoạt động nếu giữ theo đề xuất lõi.
- Dừng/thử lại/mạng ngắt không tạo hai tin nhắn hoặc hai lượt xử lý trùng.
- Không hiện hai composer lệch trạng thái ở trang chat riêng; đổi bài giữ đúng phạm vi.
- Model lỗi/timeout có phản hồi rõ ràng; kiểm chứng route trên 9Router native bằng yêu cầu nhỏ có giới hạn.
- Truy vấn dữ liệu, ảnh và lịch sử vẫn được giới hạn theo tài khoản và quyền học.
- Không còn tool/UI/config mồ côi thuộc chức năng đã phê duyệt bỏ.
- Chạy kiểm tra kiểu/build và các test liên quan; đo cùng bộ câu hỏi trước/sau. Không dùng số đo cũ trong tài liệu làm kết quả mới.

## Điểm mã nguồn chính

- `studynest_fe/src/components/user/assistant/assistant-root.tsx`: các điểm mở và provider ở root.
- `studynest_fe/src/components/user/assistant/account-panel.tsx`: hội thoại, command, queue, ảnh, mic, nguồn.
- `studynest_fe/src/components/user/assistant/assistant-settings.tsx`: voice, memory, GitHub.
- `studynest_fe/src/components/user/learning_detail/agent/agent-context.tsx`: session, screen context, mode và điều khiển client.
- `studynest_fe/src/app/(main)/(user)/chat-sql/page.tsx`: trang chat riêng.
- `studynest_be/app/agent/tools.py`: registry công cụ và quyền.
- `studynest_be/app/agent/runtime.py`: vòng model/tool, context và hoàn tất phản hồi.
- `studynest_be/app/api/v1/user/chat_sql.py`: router cũ đã chặn 410 và phần triển khai dư.
- `studynest_be/app/core/settings.py`: giới hạn và cờ tính năng.

## Cách phê duyệt

Ví dụ: “Duyệt 1–10, giữ gọi thoại và bộ nhớ” hoặc “Duyệt cả 12 mục”.
Nếu giữ một phần chức năng, ghi rõ mã và ngoại lệ trước khi triển khai.
