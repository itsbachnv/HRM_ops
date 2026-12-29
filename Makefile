# HRM-Ops — cổng: BE 5100 · FE dev 5200 · DB 5300 · Caddy 5400/5443
.PHONY: db db-down be fe test test-be test-fe e2e e2e-reset build docker up

db:            ## Chạy PostgreSQL (cổng 5300)
	docker compose -f deploy/docker-compose.yml up -d db
db-down:
	docker compose -f deploy/docker-compose.yml down
be:            ## Backend dev (cổng 5100, tự chạy migration)
	cd backend && go run ./cmd/server
fe:            ## Frontend dev (cổng 5200, proxy /api → 5100)
	cd frontend && npm run dev
test: test-be test-fe
test-be:
	cd backend && go test ./...
test-fe:
	cd frontend && npx tsc -b --noEmit && npx vitest run
e2e-reset:     ## XÓA SẠCH DB dev rồi migrate lại (chỉ cho cổng 5300)
	./scripts/e2e-reset-db.sh
e2e: e2e-reset ## Dựng dữ liệu bằng giao diện + kiểm thử Playwright (cần be + fe đang chạy)
	cd frontend && npx playwright test
build:         ## Build 1 binary có nhúng giao diện: backend/bin/hrm-ops
	cd frontend && npm run build
	rm -rf backend/web/dist && cp -r frontend/dist backend/web/dist
	cd backend && CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o bin/hrm-ops ./cmd/server
docker:        ## Build image production
	docker compose -f deploy/docker-compose.yml --profile prod build
up:            ## Chạy production (db + app + caddy)
	docker compose -f deploy/docker-compose.yml --profile prod up -d
THU = docker compose -f deploy/docker-compose.thu.yml --env-file deploy/.env.thu
.PHONY: thu thu-link thu-off
thu:           ## Bật bản thử công khai qua Cloudflare Quick Tunnel (tách bản đang dùng)
	$(THU) up -d
	@sleep 6; $(MAKE) -s thu-link
thu-link:      ## In link bản thử
	@$(THU) logs tunnel 2>&1 | grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' | tail -1
thu-off:       ## Tắt bản thử, giữ dữ liệu
	$(THU) down
