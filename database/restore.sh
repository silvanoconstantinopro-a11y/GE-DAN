#!/usr/bin/env bash
# Restauro para uma base de dados VAZIA. Uso: DATABASE_URL=... BACKUP_PASSWORD=... ./database/restore.sh ficheiro.dump.enc
set -euo pipefail
: "${DATABASE_URL:?}" "${BACKUP_PASSWORD:?}" "${1:?indique o ficheiro}"
openssl enc -d -aes-256-cbc -pbkdf2 -pass env:BACKUP_PASSWORD -in "$1" \
  | pg_restore --no-owner --exit-on-error --single-transaction --dbname "$DATABASE_URL"
echo "Restauro concluído."
