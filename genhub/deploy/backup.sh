#!/usr/bin/env bash
# usage: sudo deploy/backup.sh   -> $DEST/<time>/{db.dump,uploads.tar.gz,SHA256SUMS}
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
DEST=${DEST:-/var/backups/genhub}
out=$DEST/$(date +%Y%m%d-%H%M%S)
mkdir -p "$out.tmp"
trap 'rm -rf "$out.tmp"' EXIT

docker compose exec -T postgres pg_dump -U genhub -d genhub -Fc > "$out.tmp/db.dump"
docker compose run --rm --no-deps -T --entrypoint tar backend -C /app/uploads -czf - . > "$out.tmp/uploads.tar.gz"

# A truncated file must fail here, not on the day of the restore.
docker compose exec -T postgres pg_restore -l < "$out.tmp/db.dump" > /dev/null
tar -tzf "$out.tmp/uploads.tar.gz" > /dev/null
(cd "$out.tmp" && sha256sum db.dump uploads.tar.gz > SHA256SUMS)
mv "$out.tmp" "$out"

# >>> OFF-SITE COPY (not set up yet) <<<
# Encrypt "$out" and copy it to a cloud here, for example with restic or rclone crypt.
# Until this step exists, a dead disk loses the shop data AND every backup.

find "$DEST" -mindepth 1 -maxdepth 1 -type d -name '20??????-??????' -mtime +14 -exec rm -rf {} +
echo "$out"
