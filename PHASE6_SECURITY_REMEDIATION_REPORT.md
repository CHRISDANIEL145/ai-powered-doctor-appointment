# PHASE 6 — SECURITY REMEDIATION REPORT (STAGE 6.3)

**Date:** 2026-12-02  
**Branch:** `phase-6/production-readiness`

---

## 1. Remediated Dependency Vulnerabilities (`npm audit fix`)

All non-breaking security updates were applied and verified via `npm audit --json` across all three Node.js workspaces:

| Workspace | Vulnerabilities Before | Vulnerabilities After (`npm audit`) | Post-Fix Production (`--omit=dev`) | Verification Status |
|---|---|---|---|---|
| `backend/` | `11` (`2 critical`, `9 high`) — `mongoose`, `proxy-addr`, `body-parser`, `multer`, `path-to-regexp`, `jws`, `validator`, `lodash`, `minimatch`, `picomatch`, `brace-expansion` | **0** (`0 critical`, `0 high`, `0 moderate`, `0 low`) | **0** | `backend` `npm test` passing |
| `frontend/` | `25` (`2 critical`, `15 high`, `5 moderate`, `3 low`) — `cross-spawn`, `form-data`, `axios`, `react-router-dom`, `rollup`, `vite`, etc. | **0** (`0 critical`, `0 high`, `0 moderate`, `0 low`) | **0** | `frontend` Vitest + `vite build` passing |
| `admin/` | `23` (`1 critical`, `16 high`, `5 moderate`, `1 low`) — `cross-spawn`, `axios`, `react-router-dom`, `rollup`, `vite`, etc. | **0** (`0 critical`, `0 high`, `0 moderate`, `0 low`) | **0** | `admin` Vitest + `vite build` passing |

---

## 2. Code-Level Security Hardening Applied

1. **Strict API Cache-Control (`backend/app.js`):**
   - Added `noStoreApiHeaders` middleware on `/api/*` setting:
     - `Cache-Control: no-store, no-cache, must-revalidate, private`
     - `Pragma: no-cache`
   - Prevents shared proxies or browser caches from retaining medical profiles, reports, tokens, or AI conversation histories.
2. **Strict Helmet API Content Security Policy & Referrer Policy (`backend/app.js`):**
   - Added `contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } }` and `referrerPolicy: { policy: 'no-referrer' }` on Express API responses.
3. **Automatic Expired Session Pruning (`backend/models/sessionModel.js`):**
   - Replaced standalone `expiresAt` index with MongoDB TTL index `sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 })` so expired session documents do not accumulate indefinitely.
4. **Optional Metrics Endpoint Bearer Guard (`backend/app.js`):**
   - When `METRICS_TOKEN` is configured, `GET /metrics` enforces `Authorization: Bearer <METRICS_TOKEN>` (`401` on mismatch), preventing unauthenticated metric scraping in hardened environments.
5. **PHI-Safe Structured Logging (`backend/services/observabilityService.js`, `ai_service/observability.py`):**
   - Redacts keys matching `/password|token|secret|authorization|cookie|mfasecret|rawreport|extractedtext|signature/i` and omits patient text or clinical records from metrics and HTTP logs.
