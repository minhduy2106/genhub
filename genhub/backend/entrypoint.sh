#!/bin/sh
set -e

if [ "${#JWT_SECRET}" -lt 32 ]; then
  echo "ERROR: JWT_SECRET must be at least 32 characters. Generate one: openssl rand -hex 32"
  exit 1
fi
if ! node -e '
  try {
    const url = new URL(process.env.FRONTEND_URL || "http://localhost:3000");
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.protocol === "https:" || (local && url.protocol === "http:")) process.exit(0);
  } catch {}
  process.exit(1);
'; then
  echo "ERROR: FRONTEND_URL must use HTTPS. Plain HTTP is supported only for a local demo."
  exit 1
fi
if [ ! -w uploads ]; then
  echo "ERROR: the uploads volume is not writable by $(id -un). Fix it once with:"
  echo "  docker compose run --rm --no-deps --user root --entrypoint chown backend -R node:node /app/uploads"
  exit 1
fi
if [ -z "$SMTP_HOST" ] || [ -z "$SMTP_FROM" ]; then
  echo "WARNING: SMTP_HOST or SMTP_FROM is empty. Registration and password reset codes cannot be sent."
elif [ "$SMTP_HOST" = "mailpit" ]; then
  echo "WARNING: SMTP_HOST=mailpit is a test mailbox. Codes never reach real users."
fi

echo "Waiting for PostgreSQL..."
until node -e "
const net = require(\"net\");
let host = \"postgres\";
let port = \"5432\";
try {
  const url = new URL(process.env.DATABASE_URL);
  host = url.hostname || host;
  port = url.port || port;
} catch {}
const s = net.createConnection(Number(port), host);
s.on(\"connect\", () => { s.destroy(); process.exit(0); });
s.on(\"error\", () => { process.exit(1); });
" 2>/dev/null; do
  echo "  PostgreSQL not ready, retrying in 2s..."
  sleep 2
done
echo "PostgreSQL is ready!"

echo "Running database migrations..."
npx prisma migrate deploy 2>&1
echo "Database migrations complete."

if [ "${ENABLE_DEMO_SEED:-false}" = "true" ]; then
  echo "ENABLE_DEMO_SEED=true, running demo seed..."
  node dist/prisma/seed.js 2>&1
else
  echo "Skipping demo seed. Use ENABLE_DEMO_SEED=true only for disposable demos."
fi

echo "Starting GenHub API..."
exec node dist/src/main.js
