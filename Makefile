# Mây Mây — lệnh chuẩn cho từng môi trường. Dev và prod là hai stack Docker độc lập.
DEV_INFRA = docker compose -f docker-compose.dev.yml
DEV = docker compose
PROD = docker compose -f docker-compose.prod.yml --env-file studynest_be/.env.production

.PHONY: db-local db-shared db-pull router-export router-import dev-migrate dev-up dev-down dev-reset dev-logs prod-config prod-up prod-down prod-ps

dev-up:      ## Bật DB/Redis/Piston/Mailpit cho dev (project maymay-dev)
	$(DEV_INFRA) up -d --wait
dev-migrate: ## Nâng schema dev + test lên Alembic head (db.sql chỉ là snapshot cũ)
	cd studynest_be && APP_ENV=development .venv/bin/alembic upgrade head && APP_ENV=test .venv/bin/alembic upgrade head
dev-down:    ## Tắt stack dev, giữ dữ liệu
	$(DEV) down
dev-reset:   ## XÓA dữ liệu dev (chỉ volume maymay-dev_*, không đụng prod)
	$(DEV) down -v
dev-logs:
	$(DEV) logs -f --tail=100

prod-config: ## Kiểm tra compose production (không chạy gì)
	$(PROD) config -q && echo "prod compose OK"
prod-up:     ## Build + chạy production, có xác nhận
	@read -p "Triển khai PRODUCTION trên máy này? gõ 'prod' để tiếp tục: " a; [ "$$a" = "prod" ]
	$(PROD) up -d --build
prod-down:
	@read -p "Dừng PRODUCTION? gõ 'prod' để tiếp tục: " a; [ "$$a" = "prod" ]
	$(PROD) down
prod-ps:
	$(PROD) ps

router-export: ## Đóng gói cấu hình 9Router (provider, key) ra 9router-data.tgz để đưa sang máy khác — CHỨA SECRET
	tar -C deploy/9router -czf 9router-data.tgz data && echo "Đã tạo 9router-data.tgz (không commit, chuyển qua kênh an toàn)"
router-import: ## Nạp 9router-data.tgz vào máy này rồi khởi động lại router
	tar -C deploy/9router -xzf 9router-data.tgz && $(DEV) up -d --build router

db-local:    ## Backend dev dùng DB local studynest_dev (nhanh)
	scripts/db.sh local
db-shared:   ## Backend dev dùng thẳng DB production qua db.may-may.tech (chậm, ghi vào prod)
	scripts/db.sh shared
db-pull:     ## Kéo bản mới của DB production về DB local rồi dùng local
	scripts/db.sh pull
