#!/usr/bin/env bash
# Xóa sạch dữ liệu DB dev (cổng 5300) và chạy lại migration — CHỈ dùng cho môi trường dev/e2e.
set -euo pipefail
cd "$(dirname "$0")/../backend"
DB_URL="${DB_URL:-postgres://hrm:hrm@localhost:5300/hrm?sslmode=disable}"
case "$DB_URL" in *localhost:5300*|*127.0.0.1:5300*) ;; *) echo "Từ chối: DB_URL không phải DB dev cổng 5300"; exit 1;; esac
psql "$DB_URL" -qc "DROP SCHEMA public CASCADE; CREATE SCHEMA public; GRANT USAGE ON SCHEMA public TO hrm_ro;"
rm -rf ./data/files
DB_URL="$DB_URL" go run ./cmd/server migrate up
echo "DB đã reset."
