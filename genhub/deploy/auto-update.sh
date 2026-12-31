#!/usr/bin/env bash
# Installs the newest version that passed the checks on GitHub (branch "production").
#   sudo bash auto-update.sh install <app folder> <compose project>   turn it on, once
#   journalctl -u genhub-update                                       what it did
set -euo pipefail

REPO=${REPO:-https://github.com/minhduy2106/genhub.git}
STATE=/var/lib/genhub-update

die() { echo "LỖI: $*" >&2; exit 1; }

if [ "${1:-}" = install ]; then
  [ "$(id -u)" = 0 ] || die "cần quyền quản trị, chạy bằng sudo."
  app=$(realpath "${2:?thiếu thư mục app}") project=${3:?thiếu tên project}
  [ -f "$app/.env" ] || die "không thấy $app/.env"
  [ -n "$(docker compose --project-directory "$app" -p "$project" ps -q backend)" ] || die "app $project không chạy ở $app"
  # A copy outside the repo, so "git checkout" never rewrites the script that is running
  install -m 755 "$0" /usr/local/sbin/genhub-update
  cat > /etc/systemd/system/genhub-update.service <<UNIT
[Unit]
Description=Update GenHub to the newest checked version
Wants=network-online.target
After=network-online.target docker.service

[Service]
Type=oneshot
Environment=HOME=/root APP=$app COMPOSE_PROJECT_NAME=$project
ExecStart=/usr/local/sbin/genhub-update
TimeoutStartSec=45min
UNIT
  cat > /etc/systemd/system/genhub-update.timer <<UNIT
[Unit]
Description=Look for a new GenHub version every 2 minutes

[Timer]
OnBootSec=2min
OnUnitInactiveSec=2min

[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload
  systemctl enable --now genhub-update.timer
  echo "Đã bật. Xem nhật ký: journalctl -u genhub-update -f"
  exit
fi

cd "$APP"
mkdir -p "$STATE"
git fetch -q "$REPO" production
new=$(git rev-parse FETCH_HEAD)
# Not HEAD: after a power cut in the middle of an update, HEAD is new but the app is still old
old=$(cat "$STATE/current" 2> /dev/null || git rev-parse HEAD)
[ "$new" != "$old" ] || exit 0
[ "$new" != "$(cat "$STATE/failed" 2> /dev/null)" ] || exit 0
git merge-base --is-ancestor "$old" "$new" || die "bản trên GitHub không nối tiếp bản đang chạy (${old:0:7}), cần xem lại bằng tay."

echo "Cập nhật ${old:0:7} -> ${new:0:7}: $(git log -1 --format=%s "$new")"
port=$(sed -n 's/^FRONTEND_PORT=//p' .env)
P=$COMPOSE_PROJECT_NAME

# Before the build: Docker may delete the running version's image as soon as its tag moves
for name in backend frontend; do
  docker tag "$(docker inspect -f '{{.Image}}' "$(docker compose ps -q $name)")" "$P-$name:previous"
done

start() {
  docker compose up -d --no-build --wait --wait-timeout 300 || return 1
  for page in api/v1/health login; do
    curl -fsS -m 10 --retry 10 --retry-delay 2 --retry-all-errors -o /dev/null "http://127.0.0.1:${port:-3000}/$page" || return 1
  done
}

back() {
  echo "LỖI: $1 Quay lại ${old:0:7}." >&2
  echo "$new" > "$STATE/failed"
  for name in backend frontend; do docker tag "$P-$name:previous" "$P-$name"; done
  git checkout -q --detach "$old"
  start || die "bản cũ cũng không chạy lại được, cần xem ngay."
  die "đã quay lại ${old:0:7}, app chạy bình thường."
}

# Downloads fail now and then; a version that is really broken fails all three times
build() {
  local pause
  for pause in 0 30 120; do
    sleep "$pause"
    if docker compose build > "$STATE/build.log" 2>&1; then return; fi
    echo "Dựng chưa được."
  done
  tail -n 40 "$STATE/build.log" >&2
  return 1
}

git checkout -q --detach "$new"
build || back "không dựng được bản mới."
backup=$(deploy/backup.sh) || back "không sao lưu được."
echo "Đã sao lưu: $backup"

# A refused database change can stop half way, so try it on a copy first
pg() { docker compose exec -T postgres "$@"; }
rehearse() {
  pg dropdb -U genhub --if-exists --force update_check &&
    pg createdb -U genhub update_check &&
    pg pg_restore -U genhub -d update_check < "$backup/db.dump" &&
    docker compose run --rm --no-deps -T --entrypoint sh backend \
      -c 'DATABASE_URL="${DATABASE_URL%/*}/update_check" npx prisma migrate deploy' < /dev/null
}
if ! git diff --quiet "$old" "$new" -- backend/prisma/migrations; then
  rehearsed=yes
  rehearse || rehearsed=no
  pg dropdb -U genhub --if-exists --force update_check || true
  [ $rehearsed = yes ] || back "database không nhận thay đổi của bản mới."
fi

start || { docker compose logs --tail 30 backend >&2; back "bản mới không chạy được."; }

echo "$new" > "$STATE/current"
# "install" makes a new file, so the copy that is running now is not touched
install -m 755 deploy/auto-update.sh /usr/local/sbin/genhub-update
echo "Xong, đang chạy ${new:0:7}."
# Keep this version and the previous one; the build cache would otherwise grow with every update
docker image prune -f --filter "label=com.docker.compose.project=$P" > /dev/null || true
docker builder prune -f --filter until=168h > /dev/null || true
