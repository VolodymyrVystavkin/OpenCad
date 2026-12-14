#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"

if [[ ! -e .env ]]; then
  admin_password=$(openssl rand -hex 32)
  db_password=$(openssl rand -hex 32)
  (
    umask 077
    set -o noclobber
    printf 'OPENCAD_PORT=8765\nOPENCAD_ADMIN_PASSWORD=%s\nOPENCAD_DB_PASSWORD=%s\n' \
      "$admin_password" "$db_password" > .env
  )
fi

docker compose up -d --build --wait
echo "OpenCad is running at http://$(docker compose port app 8765)/"
