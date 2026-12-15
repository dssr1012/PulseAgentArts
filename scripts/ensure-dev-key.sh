#!/bin/bash
C=${1:-pulse-backend-dev}
docker exec -u 0 "$C" sh -c 'mkdir -p /home/node/.ssh && chmod 700 /home/node/.ssh && chown 1000:1000 /home/node/.ssh'
docker cp /home/dssr/.ssh/github_deploy "$C:/home/node/.ssh/id_ed25519"
docker exec -u 0 "$C" sh -c 'chown 1000:1000 /home/node/.ssh/id_ed25519 && chmod 600 /home/node/.ssh/id_ed25519'
docker exec -u 0 "$C" sh -c 'ssh-keyscan github.com > /home/node/.ssh/known_hosts 2>/dev/null; chown 1000:1000 /home/node/.ssh/known_hosts; chmod 600 /home/node/.ssh/known_hosts'
