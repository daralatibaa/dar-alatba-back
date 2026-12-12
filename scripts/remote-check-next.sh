#!/usr/bin/env bash
set -euo pipefail
PID=$(pgrep -n -f next-server || true)
echo "PID=${PID}"
if [ -n "${PID}" ]; then
  ls -l "/proc/${PID}/cwd"
  tr '\0' '\n' < "/proc/${PID}/environ" | grep -E '^(PWD|PORT|UPLOAD_DIR|UPLOAD_BASE_URL)=' || true
fi
ss -lntp 2>/dev/null | head -30 || netstat -lntp 2>/dev/null | head -30 || true
echo '---LOCAL_UPLOADS---'
curl -sI "http://127.0.0.1:3000/uploads/test.webp" | head -20 || true
echo '---LOCAL_PRODUCTS---'
curl -sI "http://127.0.0.1:3000/getAllProducts" | head -15 || true
echo '---PUBLIC_UPLOADS---'
curl -sI "https://api.daralatba.com/uploads/test.webp" | head -20 || true
