#!/bin/sh
set -eu
psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" --set=app_user="$DB_USER" --set=app_password="$DB_PASSWORD" --set=migration_user="$FLYWAY_USER" --set=migration_password="$FLYWAY_PASSWORD" <<'SQL'
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'migration_user', :'migration_password') \gexec
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'app_user', :'app_password') \gexec
SELECT format('CREATE SCHEMA quiznest AUTHORIZATION %I', :'migration_user') \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO %I, %I', current_database(), :'app_user', :'migration_user') \gexec
SELECT format('GRANT USAGE ON SCHEMA quiznest TO %I', :'app_user') \gexec
SQL
