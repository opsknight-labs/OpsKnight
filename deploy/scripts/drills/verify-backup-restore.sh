#!/usr/bin/env bash
set -euo pipefail

backup_file="${1:-}"
if [[ -z "$backup_file" || ! -f "$backup_file" ]]; then
  echo "Usage: deploy/scripts/drills/verify-backup-restore.sh /absolute/path/to/backup.sql[.gz]|backup.dump"
  exit 2
fi
if ! command -v docker >/dev/null 2>&1; then
  echo "Docker is required for an isolated restore drill."
  exit 2
fi

container_name="opsknight-restore-drill-$RANDOM-$RANDOM"
database_name="opsknight_restore_drill"
database_user="opsknight_restore"
database_password="restore-drill-only"
started_at="$(date +%s)"

cleanup() {
  docker rm -f "$container_name" >/dev/null 2>&1 || true
}
trap cleanup EXIT

POSTGRES_IMAGE="${POSTGRES_IMAGE:-pgvector/pgvector:pg16}"

docker run -d --name "$container_name" \
  -e POSTGRES_DB="$database_name" \
  -e POSTGRES_USER="$database_user" \
  -e POSTGRES_PASSWORD="$database_password" \
  "$POSTGRES_IMAGE" >/dev/null

ready=0
for _ in $(seq 1 60); do
  if docker logs "$container_name" 2>&1 | grep -q "database system is ready to accept connections"; then
    if docker exec "$container_name" pg_isready -U "$database_user" -d "$database_name" >/dev/null 2>&1; then
      ready=1
      break
    fi
  fi
  sleep 1
done

if [[ "$ready" -ne 1 ]]; then
  echo "PostgreSQL container failed to become ready within 60 seconds."
  exit 1
fi

docker cp "$backup_file" "$container_name:/tmp/opsknight-backup"
# Plain dumps carry ALTER ... OWNER TO and GRANT/REVOKE for roles this throwaway server does not
# have; drop them, as pg_restore --no-owner --no-privileges does for custom-format dumps below.
strip_roles="sed -E '/^ALTER .* OWNER TO /d; /^(GRANT|REVOKE) /d'"
case "$backup_file" in
  *.sql.gz)
    docker exec "$container_name" sh -c \
      "gunzip -c /tmp/opsknight-backup | $strip_roles | psql -v ON_ERROR_STOP=1 -U '$database_user' -d '$database_name'" >/dev/null
    ;;
  *.sql)
    docker exec "$container_name" sh -c \
      "$strip_roles /tmp/opsknight-backup | psql -v ON_ERROR_STOP=1 -U '$database_user' -d '$database_name'" >/dev/null
    ;;
  *)
    docker exec "$container_name" pg_restore --exit-on-error --no-owner --no-privileges \
      -U "$database_user" -d "$database_name" /tmp/opsknight-backup >/dev/null
    ;;
esac

docker exec "$container_name" psql -v ON_ERROR_STOP=1 -U "$database_user" -d "$database_name" \
  -c 'SELECT COUNT(*) AS migration_count FROM "_prisma_migrations";' \
  -c 'SELECT COUNT(*) AS incident_count FROM "Incident";' \
  -c 'SELECT COUNT(*) AS user_count FROM "User";'

finished_at="$(date +%s)"
echo "Restore drill passed in $((finished_at - started_at)) seconds using an isolated PostgreSQL container."
