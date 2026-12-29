# Phase 3 Backup and Disaster Recovery Report

---

## 1. Backup Architecture

Implemented in `backend/services/backupService.js`, `backend/scripts/backup.js`, and `backend/scripts/restore.js`.

### What Is Backed Up
1. **MongoDB Collections (`database/*.ejson.enc`)**: Every non-system collection is serialized via MongoDB Extended JSON (`BSON.EJSON`, preserving `ObjectId`, `Date`, `Number`) and encrypted at rest using **AES-256-GCM** (`BACKUP_ENCRYPTION_KEY`) with a random 12-byte IV and GCM authentication tag.
2. **Medical Document Vault (`vault/*`)**: All encrypted document blobs from `DOCUMENT_VAULT_DIR` (already AES-256-GCM encrypted with per-document IVs/tags).
3. **Sanitized Configuration Inventory (`config/env-inventory.json`)**: Records configured environment variable key names and boolean presence flags only — **never** exports secrets, passwords, API keys, or encryption keys.
4. **Integrity Manifest (`backup-manifest.json`)**: Records backup version, timestamp, source database name, file sizes, and **SHA-256 checksums** for every archived artifact.

### Storage Separation
- Backups are written outside `backend/` and outside `private_vault/` into `BACKUP_DIR` (default `../backups/backup-<ISO-timestamp>/`), and `backups/` + `private_vault/` are excluded from Git via `.gitignore`.

---

## 2. Backup Execution & Integrity Verification

```powershell
# Create and verify backup (from backend/)
node scripts/backup.js
```
`verifyBackupIntegrity(backupDir)` validates:
- No path traversal escapes in manifest `relativePath` entries.
- Presence of every manifest file.
- Exact SHA-256 checksum match against `backup-manifest.json` before any restoration occurs.

---

## 3. Isolated Test Restoration Workflow

```powershell
# Restore to an isolated test database (never overwrites live 'prescripto' by default)
node scripts/restore.js --dir "../backups/backup-<timestamp>" --target-db "prescripto_restore_test"
```

### Safeguards
- `restoreBackup()` refuses to restore onto `prescripto` unless `allowLiveOverwrite` / `--allow-live-overwrite` is explicitly passed in non-production (`NODE_ENV=production` blocks automated live overwrite).
- Automated verification in `backend/tests/phase3.security.test.js` confirmed:
  1. Encrypted backup creation of users, consents, medical documents, and vault blobs.
  2. `env-inventory.json` contains zero secret values.
  3. Tampering with a single byte in a backup file triggers `Checksum mismatch` failure and aborts restoration.
  4. Restoration into `prescripto_restore_test` + isolated restore vault succeeds with 100% matching user and decrypted document counts while leaving the original source database completely untouched.

---

## 4. Recovery & Key-Retention Notes

- **Recovery Time / Key Dependency**: Encrypted backups require `BACKUP_ENCRYPTION_KEY` (and `DOCUMENT_ENCRYPTION_KEY` for vault documents). Store both keys in an offline/external hardware-backed secrets manager separate from backup storage; losing the encryption keys makes backups unrecoverable.
- **Production Recommendation**: Schedule daily encrypted backups (`backup.js` or `mongodump --archive --gzip`) to off-host encrypted object storage with immutable retention policies and periodic automated restore drills into an isolated staging DB.
