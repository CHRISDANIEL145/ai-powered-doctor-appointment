# Phase 7 — PostgreSQL 19 Operations Guide (Windows 11 Local Development)

## 1. Service & Connection Architecture

- **Engine:** PostgreSQL 19.0 (`postgresql-x64-19` Windows service listening on `127.0.0.1:5432`).
- **Databases:**
  - `doctor_appointment_dev` — Active local development database.
  - `doctor_appointment_test` — Isolated integration/concurrency test database.
- **Least-Privilege Roles (`tools/database_migration/init_pg19_local.ps1`):**
  - `prescripto_app` (`DATABASE_URL`): Runtime DML privileges (`SELECT, INSERT, UPDATE, DELETE`) only; DDL statements are blocked.
  - `prescripto_migrator` (`MIGRATION_DATABASE_URL`, `TEST_DATABASE_URL`): Table/schema owner for Knex migrations and isolated test resets.

## 2. Knex Schema & Migration Commands

Run from `backend/`:

```powershell
# Check migration state on doctor_appointment_dev
npx knex migrate:status --knexfile database/knexfile.js

# Apply any pending migrations (uses MIGRATION_DATABASE_URL)
npx knex migrate:latest --knexfile database/knexfile.js

# Roll back last migration batch on test environment
$env:NODE_ENV='test'; npx knex migrate:rollback --knexfile database/knexfile.js
```

## 3. Seeding & Admin Provisioning

Run from `backend/`:

```powershell
# Provision an administrator account interactively/CLI (bcrypt + complexity validated)
node scripts/createAdmin.js --email admin@clinic.local --password "<StrongAdminPassword!1>" --name "System Admin"

# Seed 24 canonical doctors across 6 specialties + demo patient (non-production only)
node scripts/seed.js --confirm-destroy
```

## 4. Health Monitoring & Operational Checks

- **Windows service check:** `Get-Service postgresql-x64-19`
- **Port check:** `& "C:\Program Files\PostgreSQL\19\bin\pg_isready.exe" -h 127.0.0.1 -p 5432`
- **Express readiness endpoints:**
  - `GET http://127.0.0.1:4000/health/live` -> process liveness (`200`)
  - `GET http://127.0.0.1:4000/health/ready` -> PostgreSQL `SELECT 1` readiness + latency (`200` / `503`)
  - `GET http://127.0.0.1:4000/metrics` -> Prometheus metrics (`prescripto_postgresql_connected 1`)

## 5. Network Hardening Note

- Initial non-elevated provisioning left `C:\Program Files\PostgreSQL\19\data\postgresql.conf` with default `listen_addresses`, while `pg_hba.conf` permits local loopback `127.0.0.1/32` & `::1/128` via `scram-sha-256`. To bind exclusively to loopback at OS socket level as well, run PowerShell as Administrator, set `listen_addresses = '127.0.0.1'` in `postgresql.conf`, and restart `postgresql-x64-19`.
