#!/bin/bash
set -u
POLL_INTERVAL=30
STATE_DIR=/home/dssr/.deploy-state
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DEV_DEPLOY="$SCRIPT_DIR/deploy-dev.sh"
UAT_CONTAINER=pulse-backend-sec
DEV_CONTAINER=pulse-backend-dev
GITSSH='ssh -i /home/node/.ssh/id_ed25519 -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new'
mkdir -p "$STATE_DIR"
log(){ echo "$(date '+%F %T'): $*"; }
bash "$SCRIPT_DIR/ensure-dev-key.sh" >/dev/null 2>&1 || true
DEV_COMMIT=$(docker exec -e GIT_SSH_COMMAND="$GITSSH" "$DEV_CONTAINER" bash -c 'cd /app && git fetch origin >/dev/null 2>&1; git rev-parse origin/dev 2>/dev/null' || true)
echo "${DEV_COMMIT:-}" > "$STATE_DIR/dev-commit"
log "poller started; initial dev=${DEV_COMMIT:0:7}"
while true; do
  MASTER_NEW=$(docker exec -e GIT_SSH_COMMAND="$GITSSH" "$UAT_CONTAINER" bash -c 'cd /opt/repo 2>/dev/null && git fetch origin >/dev/null 2>&1; git rev-parse origin/master 2>/dev/null' || true)
  MASTER_OLD=$(cat "$STATE_DIR/master-commit" 2>/dev/null || true)
  if [ -n "${MASTER_NEW:-}" ] && [ "$MASTER_NEW" != "$MASTER_OLD" ]; then
    log "new master ${MASTER_NEW:0:7} — UAT deploy skipped (manual)"
    echo "$MASTER_NEW" > "$STATE_DIR/master-commit"
  fi
  DEV_NEW=$(docker exec -e GIT_SSH_COMMAND="$GITSSH" "$DEV_CONTAINER" bash -c 'cd /app && git fetch origin >/dev/null 2>&1; git rev-parse origin/dev 2>/dev/null' || true)
  DEV_OLD=$(cat "$STATE_DIR/dev-commit" 2>/dev/null || true)
  if [ -n "${DEV_NEW:-}" ] && [ "$DEV_NEW" != "$DEV_OLD" ]; then
    log "new dev ${DEV_NEW:0:7} — deploying DEV"
    if bash "$DEV_DEPLOY"; then echo "$DEV_NEW" > "$STATE_DIR/dev-commit"; log "DEV deployed OK"; else log "DEV deploy FAILED"; fi
  fi
  sleep "$POLL_INTERVAL"
done
