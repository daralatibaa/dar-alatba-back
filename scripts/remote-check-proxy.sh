#!/usr/bin/env bash
set -euo pipefail
SAMPLE=products-8cd8f11f-1328-4f42-82f9-199cee23a7dc.webp

echo '=== LOCALHOST ==='
curl -sI "http://127.0.0.1:3000/uploads/${SAMPLE}" | head -15
curl -s -o /dev/null -w 'getAllProducts=%{http_code}\n' "http://127.0.0.1:3000/getAllProducts"
curl -s -o /dev/null -w "getProductDetails=%{http_code}\n" "http://127.0.0.1:3000/getProductDetails/6ad7ad13252a1b0894d2643e"

echo '=== VIA 9000 HOST HEADER ==='
curl -sI -H 'Host: api.daralatba.com' "http://127.0.0.1:9000/uploads/${SAMPLE}" | head -20
curl -s -o /tmp/prod.json -w 'getAllProducts9000=%{http_code}\n' -H 'Host: api.daralatba.com' "http://127.0.0.1:9000/getAllProducts"
head -c 200 /tmp/prod.json; echo

echo '=== PUBLIC HTTPS ==='
curl -skI "https://api.daralatba.com/uploads/${SAMPLE}" | head -20
curl -sk -o /tmp/pub.json -w 'publicProducts=%{http_code}\n' "https://api.daralatba.com/getAllProducts"
head -c 300 /tmp/pub.json; echo

echo '=== APP LOG TAIL ==='
tail -n 40 /var/www/d7fa205b-7ca6-453c-8073-f91205f11e0a/persistent_app_*.log 2>/dev/null || true
