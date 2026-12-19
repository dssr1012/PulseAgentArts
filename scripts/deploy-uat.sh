#!/bin/bash
set -euo pipefail
# Manual UAT deploy. Run ONLY on an explicit user request.
# Builds from the git clone at /home/Git/PulseAgentArts and restarts pulse-backend-sec.
# Never copies files between environments; source of truth is git.
CONTAINER=pulse-backend-sec
WEB_CONTAINER=pulse-web-sec
WEB_VOLUME=pulseagentarts_uat_src
REPO=/home/Git/PulseAgentArts
BRANCH="${1:-dev}"

cd "$REPO"
echo "=== Deploying UAT ($BRANCH) from $REPO ==="
git fetch origin
git checkout "$BRANCH"
git reset --hard "origin/$BRANCH"
# Intentionally NO 'git clean': do not delete runtime files (whatsapp-auth, uploads,
# logs, nginx confs) that live untracked in the bind-mounted directory.
echo "commit: $(git log --oneline -1)"

docker stop "$CONTAINER" >/dev/null 2>&1 || true
DB_ENV_FILE="$(mktemp)"
trap 'rm -f "$DB_ENV_FILE"' EXIT
docker inspect "$CONTAINER" --format '{{range .Config.Env}}{{println .}}{{end}}' \
  | grep '^DATABASE_URL=' > "$DB_ENV_FILE" || true
if [ ! -s "$DB_ENV_FILE" ]; then echo "DATABASE_URL not found in $CONTAINER env"; exit 1; fi
chmod 600 "$DB_ENV_FILE"
docker run --rm --user 1000:1000 --network pulseagentarts_default \
  --env-file "$DB_ENV_FILE" -v "$REPO/backend":/app -w /app node:22 \
  bash -c 'npx prisma generate && npx prisma db push && npm run build'
docker start "$CONTAINER"

# Deploy web source from the same git ref into its UAT source volume (tracked
# files only; runtime files such as .env.local and .next are preserved).
docker run --rm --user 1000:1000 \
  -v "$REPO":/src:ro -v "$WEB_VOLUME":/app node:22 \
  bash -c 'git -c safe.directory=/src -C /src archive HEAD | tar -x -C /app'
docker restart "$WEB_CONTAINER" >/dev/null

for i in $(seq 1 15); do
  sleep 3
  if docker logs "$CONTAINER" --since 45s 2>&1 | grep -qiE 'successfully started|listening'; then
    echo "UAT deployed OK ($BRANCH $(git rev-parse --short HEAD))"
    exit 0
  fi
done
echo "UAT failed"; docker logs "$CONTAINER" --since 60s 2>&1 | tail -20; exit 1
