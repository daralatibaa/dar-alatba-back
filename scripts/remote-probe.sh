#!/usr/bin/env bash
set -euo pipefail
ROOT=/var/www/d7fa205b-7ca6-453c-8073-f91205f11e0a
cd "$ROOT/deploys/current"
echo "CWD=$(pwd)"
echo "UPLOAD_RESOLVED=$(realpath ../../storage/uploads)"
PID=$(pgrep -n -f 'next-server' || true)
echo "PID=${PID}"
if [ -n "${PID}" ] && [ -r "/proc/${PID}/environ" ]; then
  echo "---PROC_ENV_KEYS---"
  tr '\0' '\n' < "/proc/${PID}/environ" | cut -d= -f1 | sort
  echo "---PROC_ENV_SELECTED---"
  tr '\0' '\n' < "/proc/${PID}/environ" | grep -E '^(UPLOAD_|MONGO_|BLOB_|CLOUDINARY_|PORT|NODE_ENV)=' | sed -E 's/(MONGO_URL|BLOB_READ_WRITE_TOKEN|CLOUDINARY_API_SECRET|BEON_TOKEN)=.*/\1=***redacted***/'
fi
echo "---NGINX_HINTS---"
ls -la "$ROOT/public_html" || true
find /etc/nginx -type f 2>/dev/null | head -5 || true
echo "---CURL_UPLOADS---"
curl -sI "https://api.daralatba.com/uploads/does-not-exist.webp" | head -15 || true
curl -sI "https://api.daralatba.com/getAllProducts" | head -10 || true
