#!/usr/bin/env bash
# Run only on a fresh disposable runner. Do not mount any host directory or expose any port.
set -euo pipefail
cd "$(dirname "$0")"
ulimit -c 0
docker run -d --name rp18checkpg --log-driver none --network none --tmpfs /var/lib/postgresql/data:rw -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine -c listen_addresses=127.0.0.1
docker run -d --name rp18checkauth --log-driver none --network container:rp18checkpg --entrypoint sleep supabase/gotrue:v2.199.0 infinity
docker run -d --name rp18checkstore --log-driver none --network container:rp18checkpg --tmpfs /var/lib/storage:rw --entrypoint sleep supabase/storage-api:v1.98.7 infinity
docker create --network none --name rp18checkbin postgrest/postgrest:v14.18
docker cp rp18checkbin:/bin/postgrest - | docker cp - rp18checkauth:/tmp
for i in {1..30}; do
  if docker exec rp18checkpg pg_isready -U postgres -h 127.0.0.1; then break; fi
  sleep 1
done
python3 -u isolated.py
