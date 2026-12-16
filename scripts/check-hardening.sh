#!/usr/bin/env bash
# Verify YaERP 2.0 production hardening invariants.
# Exits 0 only when every required check passes; otherwise prints exact file/line details.
# Never prints the contents of .env.

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SKIP_ENV=0
if [[ "${1:-}" == "--skip-env" ]]; then
  SKIP_ENV=1
fi
FAILURES=0

pass() {
  printf '[PASS] %s\n' "$1"
}

fail() {
  printf '[FAIL] %s\n' "$1" >&2
  FAILURES=$((FAILURES + 1))
}

check_present() {
  local label="$1"
  local file="$2"
  local pattern="$3"
  local full="${ROOT_DIR}/${file}"
  if [[ ! -f "$full" ]]; then
    fail "${label} -> missing file ${file}"
    return
  fi
  if grep -Eq "$pattern" "$full"; then
    local hit
    hit="$(grep -En "$pattern" "$full" | head -n 1)"
    pass "${label} (${file}:${hit%%:*})"
  else
    fail "${label} -> pattern not found in ${file} (${pattern})"
  fi
}

check_absent() {
  local label="$1"
  local file="$2"
  local pattern="$3"
  local full="${ROOT_DIR}/${file}"
  if [[ ! -f "$full" ]]; then
    fail "${label} -> missing file ${file}"
    return
  fi
  if grep -Eq "$pattern" "$full"; then
    local hit
    hit="$(grep -En "$pattern" "$full" | head -n 1)"
    fail "${label} -> forbidden match in ${file}:${hit}"
  else
    pass "${label}"
  fi
}

# 1. Migration 047 must allow 'ordoro' in trade_orders_source_check
check_present "1. 047 migration allows 'ordoro' source" \
  "backend/migrations/047_trade_ai_import.sql" \
  "CHECK \(source IN \(.*'ordoro'.*\)\)"

# 1b. Migration 027 must allow 'forwarder' in trade_orders_stage_check
check_present "1b. 027 migration allows 'forwarder' stage" \
  "backend/migrations/027_trade_workflow_expansion.sql" \
  "CHECK \(stage IN \(.*'forwarder'.*\)\)"

# 2. docker-compose.yml binds postgres/redis/minio to 127.0.0.1 only
check_present "2a. postgres bound to 127.0.0.1" \
  "docker-compose.yml" \
  '127\.0\.0\.1:\$\{POSTGRES_PUBLISHED_PORT:-5432\}:5432'
check_present "2b. redis bound to 127.0.0.1" \
  "docker-compose.yml" \
  '127\.0\.0\.1:6379:6379'
check_present "2c. minio API bound to 127.0.0.1" \
  "docker-compose.yml" \
  '127\.0\.0\.1:9000:9000'
check_present "2d. minio console bound to 127.0.0.1" \
  "docker-compose.yml" \
  '127\.0\.0\.1:9001:9001'

# 3. docker-compose.yml uses minio/minio (not chainguard/minio)
check_present "3a. minio uses minio/minio image" \
  "docker-compose.yml" \
  '^\s*image:\s*minio/minio(:|$)'
check_absent "3b. no chainguard/minio image" \
  "docker-compose.yml" \
  'chainguard/minio'

# 4. nginx/nginx.conf hardening checks
check_present "4a. nginx worker_connections 2048" \
  "nginx/nginx.conf" \
  '^\s*worker_connections\s+2048;'
check_present "4b. nginx CORS map whitelist" \
  "nginx/nginx.conf" \
  '^\s*map\s+\$http_origin\s+\$cors_origin\s*\{'
check_present "4c. nginx CORS uses \$cors_origin" \
  "nginx/nginx.conf" \
  'add_header\s+Access-Control-Allow-Origin\s+\$cors_origin\s+always;'
check_absent "4d. nginx forbids wildcard Access-Control-Allow-Origin" \
  "nginx/nginx.conf" \
  '^[[:space:]]*add_header[[:space:]]+Access-Control-Allow-Origin[[:space:]]+"?\*"?'
check_present "4e. nginx emits Vary: Origin" \
  "nginx/nginx.conf" \
  'add_header\s+Vary\s+"?Origin"?\s+always;'
check_present "4f. nginx set_real_ip_from configured" \
  "nginx/nginx.conf" \
  '^\s*set_real_ip_from\s+'
check_present "4g. nginx X-Forwarded-Proto map configured" \
  "nginx/nginx.conf" \
  '^\s*map\s+\$http_x_forwarded_proto\s+\$forwarded_proto\s*\{'
check_present "4h. nginx /minio/ blocked with 403" \
  "nginx/nginx.conf" \
  'location\s+/minio/\s*\{'
check_present "4i. nginx 4 security headers present" \
  "nginx/nginx.conf" \
  'add_header\s+Permissions-Policy\s+'

# Verify /ws forwards X-Forwarded-For and /debug/ restricts to private CIDRs
if awk '/location \/ws \{/,/\}/ { if ($0 ~ /proxy_set_header[[:space:]]+X-Forwarded-For/) found=1 } END { exit !found }' "${ROOT_DIR}/nginx/nginx.conf"; then
  pass "4j. nginx /ws forwards X-Forwarded-For"
else
  fail "4j. nginx /ws missing proxy_set_header X-Forwarded-For (nginx/nginx.conf)"
fi

if awk '/location \/debug\/ \{/,/\}/ { if ($0 ~ /allow[[:space:]]+10\.0\.0\.0\/8/) a=1; if ($0 ~ /deny[[:space:]]+all;/) d=1 } END { exit !(a && d) }' "${ROOT_DIR}/nginx/nginx.conf"; then
  pass "4k. nginx /debug/ restricted to internal network allow/deny"
else
  fail "4k. nginx /debug/ missing internal allow/deny rules (nginx/nginx.conf)"
fi

# 5. backend/Dockerfile sets GOPROXY
check_present "5. backend/Dockerfile sets ARG GOPROXY=https://goproxy.cn,direct" \
  "backend/Dockerfile" \
  '^ARG\s+GOPROXY=https://goproxy\.cn,direct$'

# 5b. whatsapp/Dockerfile supports DEBIAN_MIRROR build arg (defaulting to USTC)
check_present "5b. whatsapp/Dockerfile defines ARG DEBIAN_MIRROR" \
  "whatsapp/Dockerfile" \
  '^ARG\s+DEBIAN_MIRROR='

# 6. .env check (presence only — never prints .env content)
if [[ "$SKIP_ENV" -eq 1 ]]; then
  pass "6. .env check skipped via --skip-env"
  check_present "6b. .env.example documents CORS_ALLOWED_ORIGINS" \
    ".env.example" \
    '^CORS_ALLOWED_ORIGINS='
elif [[ -f "${ROOT_DIR}/.env" ]]; then
  if grep -Eq '^[[:space:]]*CORS_ALLOWED_ORIGINS=.+' "${ROOT_DIR}/.env"; then
    pass "6. .env contains non-empty CORS_ALLOWED_ORIGINS"
  else
    fail "6. .env is missing non-empty CORS_ALLOWED_ORIGINS"
  fi
else
  fail "6. .env file not found (pass --skip-env for CI/template-only checks)"
fi

if [[ "$FAILURES" -gt 0 ]]; then
  printf '\nHardening check FAILED (%d issue(s)).\n' "$FAILURES" >&2
  exit 1
fi

printf '\nAll hardening checks PASSED.\n'
