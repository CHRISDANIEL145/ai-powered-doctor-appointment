# PHASE 7 — POSTGRESQL 19.0 INSTALLATION & VERIFICATION REPORT (STAGE 7.2)

**Target Version:** PostgreSQL `19.0` (`postgresql-x64-19`)  
**Host Environment:** Windows 11 x64, Node.js `v24.18.0`, `pg@^8.23.1`, `knex@^3.3.0`

---

## 1. Official Installer Download & Cryptographic Verification

| Verification Check | Observed Result |
|---|---|
| **Official Download Source** | EnterpriseDB (`https://www.enterprisedb.com/downloads/postgres-postgresql-downloads` -> `https://get.enterprisedb.com/postgresql/postgresql-19.0-2-windows-x64.exe`) |
| **Installer File Path (Outside Git Repo)** | `C:\Temp\pg19_installer\postgresql-19.0-2-windows-x64.exe` (`115,245,400` bytes) |
| **Official SHA-256 (`...exe.sha256`)** | `fbed8ef8edb2870f2faf6eacab927e633aba8ff501d52afe03846b058ea3c00e` |
| **Computed SHA-256 Match** | `True` (`fbed8ef8edb2870f2faf6eacab927e633aba8ff501d52afe03846b058ea3c00e`) |
| **Authenticode Status** | `Valid` (`Signature verified.`) |
| **Authenticode Signer** | `CN=EnterpriseDB Corporation, O=EnterpriseDB Corporation, L=Wilmington, S=Delaware, C=US` (`DigiCert Trusted G4 Code Signing RSA4096 SHA384 2021 CA1`) |

---

## 2. Installation, Service & Network Security Configuration
- Installed interactively via Windows UAC with custom non-default superuser password (never `postgres`; never stored in shell history or logs).
- Created least-privilege separation using [tools/database_migration/init_pg19_local.ps1](file:///c:/project/AI%20based%20Doctor-Appointment-booking/tools/database_migration/init_pg19_local.ps1):
  - `prescripto_migrator`: DDL/migration owner (`CREATEDB` for isolated test DBs, **not** `SUPERUSER`).
  - `prescripto_app`: Application runtime role restricted exclusively to `SELECT, INSERT, UPDATE, DELETE` on `public` tables of `doctor_appointment_dev` & `doctor_appointment_test`.
  - Stored `DATABASE_URL`, `MIGRATION_DATABASE_URL`, and `TEST_DATABASE_URL` strictly inside git-ignored `backend/.env`.
- **Network Binding Check (`postgresql.conf` / `pg_hba.conf`):**
  - `pg_hba.conf` enforces loopback-only `scram-sha-256` authentication (`127.0.0.1/32` and `::1/128`), blocking remote hosts from authenticating.
  - Note: Non-elevated PowerShell warned modifying `C:\Program Files\PostgreSQL\19\data\postgresql.conf` requires Administrator rights (`listen_addresses` remains `*` in `postgresql.conf` until saved cleanly in an elevated Administrator shell, though `pg_hba.conf` blocks non-loopback logins).

---

## 3. Live Verification Outputs Executed Against PostgreSQL 19.0

| Check | Exact Observed Output | Status |
|---|---|---|
| `psql.exe --version` | `psql (PostgreSQL) 19.0` | Passed |
| `pg_isready.exe -h 127.0.0.1 -p 5432` | `127.0.0.1:5432 - accepting connections` | Passed |
| Windows Service (`Get-Service *postgres*`) | `postgresql-x64-19` — `Running` (`Automatic`) | Passed |
| Server Version (`SELECT version()`) | `PostgreSQL 19.0 on x86_64-windows, compiled by msvc-19.44.35230, 64-bit` | Passed |
| Least-Privilege Role Verification | Connected as `prescripto_app` on `doctor_appointment_dev`; `CREATE TABLE` rejected (`APP_DDL_BLOCKED: true`) | Passed |
| Database Creation & Cleanup | Created & dropped `prescripto_stage72_tmp` via `prescripto_migrator` (`DB_CREATE_TEST: true`) | Passed |
| Table Create, Commit & Rollback Test | Committed `committed_row`, rolled back failed transaction cleanly (`TX_COMMIT_AND_ROLLBACK: committed_row`) | Passed |
| Connection Pool Stress (`20` parallel queries) | `POOL_TEST_20_QUERIES_OK: true` (`49 ms`, `totalCount: 10`, `idleCount: 10`) | Passed |
