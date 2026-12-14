#!/bin/bash
# TechAIPILOT nightly database backup (run by /etc/cron.d/techaipilot-backup)
# - writes a compressed pg_dump to /opt/techaipilot/backups (keeps 14 days)
# - copies the newest one to /home/unioncd7/techaipilot-backups/latest.dump
#   so it can be downloaded from cPanel File Manager (outside public_html, not web-served)
set -euo pipefail

APP_DIR=/opt/techaipilot
KEEP_DAYS=14
OFFSITE_DIR=/home/unioncd7/techaipilot-backups

cd "$APP_DIR"
mkdir -p backups
chmod 700 backups

STAMP=$(date +%F_%H%M)
FILE="backups/techpilot_${STAMP}.dump"

docker compose -f docker-compose.yml -f docker-compose.whm.yml exec -T db \
  pg_dump -U techpilot -d techpilot -Fc > "$FILE"

if [ ! -s "$FILE" ]; then
  echo "$(date -Is) ERROR: backup file is empty, removing it"
  rm -f "$FILE"
  exit 1
fi
chmod 600 "$FILE"

# Delete backups older than KEEP_DAYS days
find backups -name 'techpilot_*.dump' -mtime +"$KEEP_DAYS" -delete

# Copy newest backup where cPanel File Manager can reach it
mkdir -p "$OFFSITE_DIR"
cp -f "$FILE" "$OFFSITE_DIR/latest.dump"
chown -R unioncd7:unioncd7 "$OFFSITE_DIR"
chmod 700 "$OFFSITE_DIR"
chmod 600 "$OFFSITE_DIR/latest.dump"

echo "$(date -Is) OK $FILE ($(du -h "$FILE" | cut -f1))"
