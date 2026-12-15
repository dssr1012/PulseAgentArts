#!/bin/bash
set -euo pipefail
# Manual UAT deploy. Run ONLY on an explicit user request.
# Builds from the git clone at /home/Git/PulseAgentArts and restarts pulse-backend-sec.
# Never copies files between environments; source of truth is git.
CONTAINER=pulse-backend-sec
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

docker stop "$CONTAINER"
docker run --rm --user 1000:1000 -v "$REPO/backend":/app -w /app node:22 bash -c 'npm run build'
docker start "$CONTAINER"

for i in $(seq 1 15); do
  sleep 3
  if docker logs "$CONTAINER" --since 45s 2>&1 | grep -qiE 'successfully started|listening'; then
    echo "UAT deployed OK ($BRANCH $(git rev-parse --short HEAD))"
    exit 0
  fi
done
echo "UAT failed"; docker logs "$CONTAINER" --since 60s 2>&1 | tail -20; exit 1
