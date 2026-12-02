# Бэкап БД

Дамп делает `scripts/backup.sh` (pg_dump → gzip, права `600`, каталог `700`, проверка, что дамп не пустой). Файлы
`hmsrent_<дата>_<метка>.sql.gz` лежат в `/var/backups/hms-rent`, хранятся 14 последних (`BACKUP_DIR`, `BACKUP_KEEP`).
Скрипт запускают `deploy.sh` перед каждой выкаткой (метка — короткий sha) и ночной таймер (метка `timer`). Ротация
общая: частые выкатки сокращают срок хранения ночных дампов.

## Ночной таймер (один раз на сервере)

Путь `/opt/hms-rent` в `scripts/systemd/hms-rent-backup.service` — каталог клона проекта; при другом пути правится
перед копированием.

```bash
cd /opt/hms-rent
sudo cp scripts/systemd/hms-rent-backup.service scripts/systemd/hms-rent-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now hms-rent-backup.timer
systemctl list-timers hms-rent-backup.timer          # когда следующий запуск (по умолчанию 03:30)
sudo systemctl start hms-rent-backup.service         # снять дамп сейчас и проверить результат
journalctl -u hms-rent-backup.service -n 20          # итог последнего запуска
```

Другие `BACKUP_DIR`/`BACKUP_KEEP`: `sudo systemctl edit hms-rent-backup.service` и в секции `[Service]` строки
`Environment=BACKUP_KEEP=30`.

## Восстановление

Восстановление заменяет данные, поэтому его выполняют осознанно: сначала остановить приложение, затем залить дамп в
чистую БД.

```bash
cd /opt/hms-rent
sudo docker compose -f docker-compose.prod.yml stop backend worker
sudo docker compose -f docker-compose.prod.yml exec -T db psql -U hmsrent -d postgres \
  -c "DROP DATABASE hmsrent" -c "CREATE DATABASE hmsrent OWNER hmsrent"
sudo sh -c 'gzip -dc /var/backups/hms-rent/<файл>.sql.gz' \
  | sudo docker compose -f docker-compose.prod.yml exec -T db psql -U hmsrent -d hmsrent
sudo ./scripts/deploy.sh --redeploy                 # поднять backend и worker, миграции применятся при старте
```

Дамп стоит хотя бы раз проверить на отдельной машине (то же без `stop` и `DROP`) и убедиться, что порталом открываются
брони и журнал событий.
