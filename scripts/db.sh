#!/usr/bin/env bash
# Chuyển DB dev giữa bản sao local (nhanh) và DB production dùng chung qua tunnel (chậm ~135ms/query).
#   scripts/db.sh local    dùng studynest_dev trong container local
#   scripts/db.sh shared   dùng thẳng DB production qua db.may-may.tech
#   scripts/db.sh pull     kéo bản mới của DB production về studynest_dev (ghi đè dữ liệu local) rồi dùng local
set -euo pipefail
cd "$(dirname "$0")/.."
ENVF=.env
url() { grep -E "^MAYMAY_DB_URL(_SHARED)?=" "$ENVF" | head -1 | cut -d= -f2-; }
[ -f "$ENVF" ] || { echo "Thiếu $ENVF"; exit 1; }
set_mode() {
  local u; u=$(url); [ -n "$u" ] || { echo "Chưa có MAYMAY_DB_URL trong $ENVF"; exit 1; }
  grep -vE "^MAYMAY_DB_URL(_SHARED)?=" "$ENVF" > "$ENVF.new" || true
  echo "MAYMAY_DB_URL_SHARED=$u" >> "$ENVF.new"
  [ "$1" = shared ] && echo "MAYMAY_DB_URL=$u" >> "$ENVF.new"
  mv "$ENVF.new" "$ENVF"
  docker compose up -d --force-recreate backend
  echo "DB dev: $1"
}
case "${1:-}" in
  local|shared) set_mode "$1" ;;
  pull)
    u=$(url | sed 's#postgresql+asyncpg#postgresql#')
    docker compose up -d dbtunnel postgres
    docker compose stop backend
    docker exec maymay-dev-db sh -c "pg_dump -Fc --no-owner --no-acl '$u' -f /tmp/prod.dump"
    docker exec maymay-dev-db psql -U maymay_dev -d postgres -v ON_ERROR_STOP=1 \
      -c "select pg_terminate_backend(pid) from pg_stat_activity where datname='studynest_dev'" \
      -c "drop database if exists studynest_dev" -c "create database studynest_dev owner maymay_dev" >/dev/null
    docker exec maymay-dev-db psql -U maymay_dev -d studynest_dev -c "create extension if not exists vector" -c 'create extension if not exists "uuid-ossp"' >/dev/null
    # Dump qua tunnel có các dòng SET (pg_attver=...) mà Postgres local không hiểu -> lọc bỏ.
    docker exec maymay-dev-db sh -c "pg_restore --no-owner --no-acl -f - /tmp/prod.dump | grep -v 'SET (pg_attver=' | psql -q -U maymay_dev -d studynest_dev -v ON_ERROR_STOP=1 >/dev/null"
    docker exec maymay-dev-db rm -f /tmp/prod.dump
    set_mode local ;;
  *) echo "Dùng: $0 local|shared|pull"; exit 1 ;;
esac
