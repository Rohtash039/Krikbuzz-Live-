#!/bin/sh
# The project's own 50-client test against a server the size of Render's free plan (0.1 CPU,
# 512 MB): balls to every client within a second while signups hammer the same server.
#   docker compose up -d postgres
#   docker build -t krik-load:after .
#   sh tests/load/contract.sh krik-load:after
# CONTRACT_ENV="-e LOG_LEVEL=warn" adds settings to the server.
# Uses only its own database (krik_load_test) and containers (krik-load-*).
set -u
export MSYS_NO_PATHCONV=1 # Git Bash would otherwise rewrite the paths given to Docker
image=${1:?usage: contract.sh <image>}
tests="$(cd "$(dirname "$0")/.." && (pwd -W 2>/dev/null || pwd))" # Docker on Windows wants A:/ paths
sql() { docker exec krickbuzz-postgres-1 psql -U krik -d krik -qc "$1" 2>/dev/null; }

docker rm -f krik-load-server >/dev/null 2>&1
sql "DROP DATABASE IF EXISTS krik_load_test WITH (FORCE)"
sql "CREATE DATABASE krik_load_test"
docker run -d --name krik-load-server --network krickbuzz_default --memory 512m \
  -e DATABASE_URL=postgres://krik:krik@postgres:5432/krik_load_test -e JWT_SECRET=load-test-only \
  -e COMMENTARY_WARMUP=false ${CONTRACT_ENV:-} "$image" >/dev/null
sleep 6 # start at full speed, then hold it to the small size
docker update --cpus 0.1 krik-load-server >/dev/null
docker run --rm --name krik-load-gen --network krickbuzz_default -v "$tests:/app/tests:ro" \
  -e BASE_URL=http://krik-load-server:3000 -e SECONDS=60 "$image" node tests/load/fifty-clients.js
result=$?
docker rm -f krik-load-server >/dev/null
sql "DROP DATABASE krik_load_test WITH (FORCE)"
exit $result
