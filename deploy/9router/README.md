# 9Router local (Docker)

Chạy cùng `docker compose up -d` (service `router`, cổng máy host `127.0.0.1:20130` (trong container vẫn 20128), trong mạng compose là `http://router:20128/v1`).

Dữ liệu (provider đã đăng nhập, API key, DB) nằm ở `deploy/9router/data/` — **chứa secret, đã gitignore, không commit**.

## Máy mới
1. Chép thư mục `deploy/9router/data/` từ máy cũ sang (hoặc để trống rồi cấu hình lại).
2. `docker compose up -d --build router`
3. Mở http://localhost:20130/dashboard → đăng nhập provider, tạo API key.
4. Điền key vào `studynest_be/.env.docker.local`:
   ```
   NINEROUTER_BASE_URL=http://router:20128/v1
   NINEROUTER_API_KEY=<key tạo ở dashboard>
   ```
5. `docker compose restart backend`

## Đưa sang máy khác (không cài lại gì)
- Máy cũ: `make router-export` → tạo `9router-data.tgz` (chứa secret, gửi qua kênh an toàn).
- Máy mới: đặt file vào thư mục gốc repo, `make router-import`. Router chạy luôn với provider và key cũ.
- Dashboard: http://localhost:20130/dashboard (mật khẩu dev `123456`, đặt trong compose).
