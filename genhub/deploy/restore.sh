#!/usr/bin/env bash
# usage: sudo deploy/restore.sh <backup dir>
# Needs an EMPTY database: only postgres running, the backend never started on it.
set -euo pipefail
src=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
(cd "$src" && sha256sum -c SHA256SUMS)

n=$(docker compose exec -T postgres psql -U genhub -d genhub -Atc "select count(*) from pg_tables where schemaname='public'")
[ "$n" = 0 ] || { echo "The database is not empty ($n tables). Nothing was changed." >&2; exit 1; }

docker compose exec -T postgres pg_restore -U genhub -d genhub --no-owner --single-transaction --exit-on-error < "$src/db.dump"
docker compose run --rm --no-deps -T --user root --entrypoint sh backend \
  -c 'tar -C /app/uploads -xzf - && chown -R node:node /app/uploads' < "$src/uploads.tar.gz"
docker compose exec -T postgres psql -U genhub -d genhub -qc 'ANALYZE'
echo "Restored from $src"
