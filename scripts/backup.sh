#!/usr/bin/env bash
# Дамп БД HMS Rent в $BACKUP_DIR с ротацией. Запускается из deploy.sh перед выкаткой и по таймеру systemd
# (scripts/systemd/, порядок установки и восстановления — docs/BACKUP.md):
#   sudo ./scripts/backup.sh [метка]     метка попадает в имя файла (deploy.sh передаёт короткий sha, таймер — «timer»)
#   Параметры окружения: BACKUP_DIR (/var/backups/hms-rent), BACKUP_KEEP (сколько последних дампов хранить, 14).
set -Eeuo pipefail

main() {
  local BACKUP_DIR="${BACKUP_DIR:-/var/backups/hms-rent}" BACKUP_KEEP="${BACKUP_KEEP:-14}" LABEL="${1:-manual}"
  local ROOT DUMP
  ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  die() { printf '\033[1;31mОшибка: %s\033[0m\n' "$*" >&2; exit 1; }

  cd "$ROOT"
  docker info >/dev/null 2>&1 || die "нет доступа к Docker (запустите через sudo)"
  mkdir -p "$BACKUP_DIR" && chmod 700 "$BACKUP_DIR"
  # compose-файл прод-стека; HTTPS-оверлей для обращения к db не нужен
  docker compose -f docker-compose.prod.yml ps --status running --services | grep -qx db \
    || die "контейнер db не запущен — бэкап невозможен. Первый запуск стека: IMAGE_TAG=<sha> docker compose -f docker-compose.prod.yml up -d"
  DUMP="$BACKUP_DIR/hmsrent_$(date +%F_%H%M%S)_${LABEL}.sql.gz"
  (umask 077; docker compose -f docker-compose.prod.yml exec -T db pg_dump -U hmsrent hmsrent | gzip > "$DUMP") \
    || { rm -f "$DUMP"; die "pg_dump завершился с ошибкой"; }
  [[ -s "$DUMP" && "$(gzip -dc "$DUMP" | wc -c)" -gt 0 ]] || { rm -f "$DUMP"; die "бэкап пустой"; }
  echo "Бэкап: $DUMP ($(du -h "$DUMP" | cut -f1))"
  # shellcheck disable=SC2012  # имена дампов формирует сам скрипт
  ls -1t "$BACKUP_DIR"/hmsrent_*.sql.gz 2>/dev/null | tail -n +"$((BACKUP_KEEP + 1))" | xargs -r rm -f
  chmod 600 "$BACKUP_DIR"/hmsrent_*.sql.gz 2>/dev/null || true   # заодно закрываем дампы, сделанные прежними версиями
}

main "$@"
