#!/usr/bin/env bash
# Cópia de segurança cifrada. Uso: DATABASE_URL=... BACKUP_PASSWORD=... ./database/backup.sh [pasta]
set -euo pipefail
: "${DATABASE_URL:?}" "${BACKUP_PASSWORD:?}"
destino="${1:-backups}"; mkdir -p "$destino"
ficheiro="$destino/sige-$(date +%Y%m%d-%H%M%S).dump.enc"
pg_dump --format=custom --no-owner "$DATABASE_URL" \
  | openssl enc -aes-256-cbc -pbkdf2 -salt -pass env:BACKUP_PASSWORD -out "$ficheiro"
echo "Cópia criada: $ficheiro"
