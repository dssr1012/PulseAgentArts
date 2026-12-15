#!/bin/bash
# Remove stale statement-preview temp files (PENTEST M-4) to avoid disk exhaustion
# from uploads that are never confirmed. Usage: cleanup-previews.sh [DIR] [DAYS]
set -euo pipefail
DIR="${1:-/home/Git/PulseAgentArts/backend/uploads/statements}"
DAYS="${2:-7}"
if [ ! -d "$DIR" ]; then echo "cleanup-previews: no dir $DIR"; exit 0; fi
find "$DIR" -type f -mmin +$((DAYS * 24 * 60)) -delete 2>/dev/null || true
echo "[$(date '+%F %T')] cleaned preview files older than ${DAYS}d in $DIR"
