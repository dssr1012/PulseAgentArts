#!/bin/bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CONTAINER=pulse-backend-dev
GITSSH='ssh -i /home/node/.ssh/id_ed25519 -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new'
echo "=== Deploying DEV (dev branch) ==="
bash "$SCRIPT_DIR/ensure-dev-key.sh" "$CONTAINER" >/dev/null 2>&1 || true
docker exec -e GIT_SSH_COMMAND="$GITSSH" "$CONTAINER" bash -c 'cd /app && git fetch origin && git checkout dev && git reset --hard origin/dev && git clean -fd'
echo "commit: $(docker exec "$CONTAINER" git -C /app log --oneline -1)"
docker stop "$CONTAINER" >/dev/null 2>&1 || true
docker run --rm --user 1000:1000 -v pulseagentarts_dev_src:/app -w /app/backend node:22 bash -c 'npx prisma generate && npm run build'
docker start "$CONTAINER"
for i in $(seq 1 12); do
  sleep 3
  if docker logs "$CONTAINER" --since 40s 2>&1 | grep -qi "listening"; then echo "DEV deployed OK"; exit 0; fi
done
echo "DEV failed"; docker logs "$CONTAINER" --since 60s 2>&1 | tail -15; exit 1
