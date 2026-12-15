#!/bin/bash
# Periodic UAT database backup (pg_dump) from the live postgres-sec container.
# Read-only against the DB. Writes a timestamped custom dump + plain SQL.
set -euo pipefail

CONT=pulseexpends-postgres-sec
DEST_BASE=/home/dssr/backups/pulseagentarts
TS=$(date +%Y%m%d-%H%M%S)
DEST="$DEST_BASE/uat-$TS"

envval() { docker inspect "$CONT" --format '{{range .Config.Env}}{{println .}}{{end}}' | sed -n "s/^$1=//p" | head -1; }
DB=$(envval POSTGRES_DB)
USR=$(envval POSTGRES_USER)
PW=$(envval POSTGRES_PASSWORD)

mkdir -p "$DEST"
docker exec -e PGPASSWORD="$PW" "$CONT" pg_dump -U "$USR" -d "$DB" --format=custom -f /tmp/_uat.dump
docker cp "$CONT:/tmp/_uat.dump" "$DEST/pulseexpends-uat.dump"
docker exec "$CONT" rm -f /tmp/_uat.dump
docker exec -e PGPASSWORD="$PW" "$CONT" pg_dump -U "$USR" -d "$DB" > "$DEST/pulseexpends-uat.sql"

echo "$DEST" > "$DEST_BASE/LAST_UAT_BACKUP"
# Keep only the 14 most recent backups
ls -1dt "$DEST_BASE"/uat-* 2>/dev/null | tail -n +15 | xargs -r rm -rf

echo "[$(date '+%F %T')] UAT backup OK: $DEST"
