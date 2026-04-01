#!/bin/sh
set -e

# Symlink /app/userData → /data (volume persistente)
# Precisa ser feito em runtime porque VOLUME cria /data após o build
rm -rf /app/userData
ln -sf /data /app/userData

# Permite operações git no workspace montado (owner diferente do container)
git config --global --add safe.directory /workspace 2>/dev/null || true

exec "$@"
