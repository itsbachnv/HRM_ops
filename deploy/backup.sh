#!/usr/bin/env bash
# Sao lưu hằng đêm: pg_dump + thư mục file ảnh, giữ 14 bản. Cron: 0 2 * * * /path/deploy/backup.sh
set -euo pipefail
DIR="${BACKUP_DIR:-/var/backups/hrm-ops}"
KEEP="${KEEP:-14}"
TS="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$DIR"
docker exec hrm-ops-db pg_dump -U "${DB_USER:-hrm}" -Fc "${DB_NAME:-hrm}" > "$DIR/db-$TS.dump"
docker run --rm -v hrm-ops_hrm_files:/data:ro -v "$DIR":/backup alpine tar czf "/backup/files-$TS.tgz" -C /data .
ls -1t "$DIR"/db-*.dump | tail -n +$((KEEP+1)) | xargs -r rm -f
ls -1t "$DIR"/files-*.tgz | tail -n +$((KEEP+1)) | xargs -r rm -f
echo "Backup xong: $DIR ($TS)"
