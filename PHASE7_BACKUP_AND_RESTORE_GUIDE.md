# Phase 7 — PostgreSQL Backup & Restore Guide

**Services:** `backend/services/backupService.js`, `backend/scripts/backup.js`, `backend/scripts/restore.js`  
**Encryption:** AES-256-GCM (`BACKUP_ENCRYPTION_KEY` or fallback SHA-256 derived from `DOCUMENT_ENCRYPTION_KEY`) + SHA-256 checksum manifest.

## 1. Automated Encrypted Application Snapshot (`backup.js`)

Run from `backend/`:

```powershell
node scripts/backup.js
```

What this performs:
1. Exports all 22 PostgreSQL application/security tables in foreign-key dependency order (`users`, `admins`, `specialties`, `doctor_profiles`, `doctor_verifications`, `account_sessions`, `appointments`, `doctor_blocked_slots`, `payments`, `consultation_notes`, `health_profiles`, `health_profile_conditions`, `health_profile_allergies`, `health_profile_medications`, `medical_documents`, `conversations`, `messages`, `feedback`, `knowledge_sources`, `consent_records`, `consent_history`, `audit_logs`).
2. Encrypts each table JSON payload individually into `database/<table>.json.enc`.
3. Copies encrypted AES-256-GCM medical document blobs from `DOCUMENT_VAULT_DIR` into `vault/`.
4. Writes a secret-free environment key inventory into `config/env-inventory.json`.
5. Computes SHA-256 hashes for every archived file into `backup-manifest.json` (`version: '2.0-pg'`).
6. Automatically runs `verifyBackupIntegrity(backupDir)` and exits non-zero if any checksum fails.

## 2. Native PostgreSQL `pg_dump` Backup (Optional DBA Snapshot)

```powershell
$ts = Get-Date -Format "yyyyMMdd_HHmmss"
& "C:\Program Files\PostgreSQL\19\bin\pg_dump.exe" -h 127.0.0.1 -p 5432 -U prescripto_migrator -Fc -f "backups\prescripto_pg19_$ts.dump" doctor_appointment_dev
```

## 3. Isolated Restore Drill & Verification (`restore.js`)

**Safety Guard:** `restoreBackup()` refuses to overwrite `doctor_appointment_dev` or `prescripto` unless `--allow-live-overwrite` is passed explicitly.

To perform a safe isolated restoration drill into a separate migrated PostgreSQL database (such as `prescripto_restore_test` or `TEST_DATABASE_URL`):

```powershell
cd backend
node scripts/restore.js --dir ..\backups\pg-backup-<timestamp> --target-url "<migrator_connection_string_to_isolated_db>" --target-vault ..\backups\restored_vault_test
```

Restore execution sequence:
1. Validates all file paths and SHA-256 checksums against `backup-manifest.json` before touching the target database.
2. Temporarily disables `trg_audit_logs_immutable` within an atomic transaction on the isolated target DB so historical immutable `audit_logs` rows can be rehydrated cleanly.
3. Decrypts every `database/<table>.json.enc` archive, restores rows in topological FK order, re-enables `trg_audit_logs_immutable`, and restores vault blobs into `targetVaultDir`.
4. Tested automatically in `backend/tests/phase3.security.test.js` (creating isolated `prescripto_restore_test`, verifying row counts, confirming live DB untouched, rejecting primary DB overwrite, and detecting single-byte tampering via SHA-256 mismatch).
