#!/usr/bin/env bash
# One command to run SetuHaul locally:   ./run.sh
#
# Needs Node 22+ and a local PostgreSQL 17 (e.g. `brew install postgresql@17 && brew services start postgresql@17`).
# Safe to run again: every step skips what is already done. It never touches a remote database.
#   - creates web/.env.local on first run (random auth secret and demo password, written to the file, never printed)
#   - creates the local database `setuhaul_dev` if it doesn't exist
#   - installs packages, applies migrations, imports the supplied snapshot, adds the optional 5–6 Aug demo plan,
#     creates the demo staff accounts, then starts the app on http://localhost:3000
# Set RUN_NO_SERVER=1 to stop before starting the app.
set -euo pipefail
cd "$(dirname "$0")/web"

DB_NAME="${SETUHAUL_DB:-setuhaul_dev}"
LOCAL_URL="postgres://localhost:5432/${DB_NAME}"

command -v node >/dev/null || { echo "Node.js 22+ is required"; exit 1; }
command -v psql >/dev/null || { echo "PostgreSQL 17 (psql, createdb) is required"; exit 1; }

if [ ! -f .env.local ]; then
  echo "• creating web/.env.local"
  secret="$(openssl rand -hex 32)"
  password="demo-$(openssl rand -hex 6)"
  sed -e "s#^DATABASE_URL=.*#DATABASE_URL=${LOCAL_URL}#" \
      -e "s#^BETTER_AUTH_SECRET=.*#BETTER_AUTH_SECRET=${secret}#" \
      -e "s#^SEED_DEMO_PASSWORD=.*#SEED_DEMO_PASSWORD=${password}#" \
      .env.example > .env.local
  echo "  demo staff password saved in web/.env.local (SEED_DEMO_PASSWORD)"
fi

# Refuse to run the seed steps against anything but a local database.
db_url="$(grep -E '^DATABASE_URL=' .env.local | head -1 | cut -d= -f2-)"
case "$db_url" in
  ""|postgres://localhost*|postgresql://localhost*|postgres://127.0.0.1*|postgresql://127.0.0.1*) ;;
  *) echo "web/.env.local points at a non-local database; ./run.sh only sets up local databases."; exit 1 ;;
esac

if ! psql -lqt | cut -d'|' -f1 | grep -qw "$DB_NAME"; then
  echo "• creating database ${DB_NAME}"
  createdb "$DB_NAME"
fi

echo "• installing packages";        npm install --no-audit --no-fund --loglevel=error
echo "• applying migrations";        npm run -s db:migrate
echo "• importing the snapshot"
if ! npm run -s db:seed; then echo "  (already imported, kept as is)"; fi
echo "• adding the 5–6 Aug demo plan"; npm run -s db:seed:extra
echo "• creating demo staff accounts"; npm run -s db:bootstrap

[ "${RUN_NO_SERVER:-0}" = "1" ] && { echo "done"; exit 0; }
echo "• starting http://localhost:3000  (Demo studio needs no login)"
exec npm run dev
