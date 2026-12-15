# 9Router chạy trên máy

9Router chạy riêng trên máy host, ngoài vòng đời Docker Compose của Mây Mây.

## Khởi động

```sh
9router --host 0.0.0.0 --port 20128 --no-browser
```

Mở http://localhost:20128/dashboard để đăng nhập provider, tạo API key và cấu hình model.
Bind `0.0.0.0` để backend trong Docker truy cập được 9Router trên máy host.

## Kết nối backend

Compose mặc định dùng `http://host.docker.internal:20128/v1` và khai báo host gateway
cho backend. Có thể ghi đè bằng biến `NINEROUTER_BASE_URL` khi chạy Compose.

Điền API key vào `studynest_be/.env.docker.local` (không commit):

```dotenv
LLM_PROVIDER=9router
NINEROUTER_API_KEY=<key tạo ở dashboard>
```

Áp dụng thay đổi bằng `docker compose up -d --no-deps backend`.
Backend chạy trực tiếp trên máy dùng `NINEROUTER_BASE_URL=http://localhost:20128/v1`.

## Dữ liệu

Provider, API key và cấu hình native nằm trong `~/.9router/` — chứa secret, không commit.
Xuất/nhập cấu hình bằng chức năng Database trong Settings của dashboard.

Dữ liệu Docker cũ trong `deploy/9router/data/` được giữ để khôi phục nếu cần và vẫn
được gitignore. Các lệnh `make router-export` / `make router-import` dành cho Docker
đã được bỏ; Compose không còn service `router`.
