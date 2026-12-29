# PHASE 6 — BACKUP & RECOVERY VERIFICATION REPORT (STAGE 6.8)

**Backup Service Implementation:** [backend/services/backupService.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/services/backupService.js)  
**Test Coverage:** [backend/tests/phase3.security.test.js](file:///c:/project/AI%20based%20Doctor-Appointment-booking/backend/tests/phase3.security.test.js#L596-L668) (`Section 6: Backup, Integrity Check & Isolated Test Restoration`)

---

## 1. Backup Architecture & Cryptographic Integrity
1. **`createBackup({ db, vaultDir, backupRootDir })`:**
   - Exports all non-system MongoDB collections as strict Extended JSON (`EJSON`) encrypted using **AES-256-GCM** (`*.ejson.enc`, random 12-byte IV + 16-byte authTag, key derived from `BACKUP_ENCRYPTION_KEY` / `DOCUMENT_ENCRYPTION_KEY`).
   - Copies AES-256-GCM encrypted medical document vault blobs from `DOCUMENT_VAULT_DIR` into `vault/`.
   - Writes sanitized configuration presence inventory (`config/env-inventory.json`) recording only boolean key presence (never exporting `JWT_SECRET`, `DOCUMENT_ENCRYPTION_KEY`, `BACKUP_ENCRYPTION_KEY`, or tokens).
   - Emits `backup-manifest.json` containing SHA-256 checksums and file sizes for every archived artifact.
2. **`verifyBackupIntegrity(backupDir)`:**
   - Validates every manifest entry against path-escape traversal (`path.resolve(backupDir)` prefix check) and compares computed SHA-256 digests against manifest hashes.
3. **`restoreBackup({ backupDir, targetDb, targetVaultDir, allowLiveOverwrite = false })`:**
   - Re-verifies full SHA-256 integrity prior to touching any collection.
   - Explicitly refuses overwriting the live primary database `'prescripto'` unless `allowLiveOverwrite: true` is deliberately supplied.
   - Decrypts each `.ejson.enc` archive, restores into the target isolated DB (`targetDb`), and copies vault blobs into `targetVaultDir`.

---

## 2. Verified Backup & Restore Test Scenarios (Synthetic Data Only)
In `backend/tests/phase3.security.test.js`, using synthetic test data cleanly isolated in `MongoMemoryServer`:
1. Created encrypted backup of synthetic user + encrypted medical report vault blob + config inventory.
2. Confirmed zero secret leaks (`JWT_SECRET` and `DOCUMENT_ENCRYPTION_KEY` absent from `env-inventory.json`).
3. Verified SHA-256 integrity pass (`valid === true`).
4. Restored backup cleanly into a separate database (`prescripto_restore_test`) and separate vault directory (`tempRestoreVaultDir`), verifying exact record counts (`users: 1`, `medicaldocuments: 1`) and user match while leaving primary test DB untouched.
5. Confirmed guard rejects restoring directly onto `databaseName: 'prescripto'` without override.
6. Corrupted 1 byte of an encrypted backup file and verified `verifyBackupIntegrity` detects `Checksum mismatch` (`valid === false`).

---

## 3. Production Operational Readiness Note (2027)
- `mongodump` / `mongosh` are not pre-installed globally on the local Windows host; `backupService.js` provides portable JavaScript EJSON + AES-256-GCM snapshots without requiring external binaries, while Docker `mongo:8.0` includes `mongosh` cleanly inside `docker-compose.yml` for containerized workflows.
