# Phase 3 India Healthcare & Data Protection Compliance Readiness

**Disclaimer:** This document maps implemented technical controls to Indian statutory and regulatory frameworks for engineering readiness prior to deployment. **Implementing technical controls does not by itself constitute legal compliance.** Formal legal sign-off by qualified Indian healthcare and privacy counsel is required before production launch.

---

## 1. Official Regulatory & Statutory References

1. **Digital Personal Data Protection Act, 2023 (DPDP Act)** & **Digital Personal Data Protection Rules, 2025** (Notified by MeitY via Extraordinary Gazette on **November 13, 2025**: Notification **G.S.R. 843(E)** for Act commencement and **G.S.R. 846(E)** for Rules):
   - **Phase I (November 13, 2025)**: Operationalization of the Data Protection Board of India (DPBI).
   - **Phase II (November 13, 2026)**: Rule 4 & Section 6(7) — Consent Manager registration/obligations.
   - **Phase III (May 13, 2027)**: Rules 3, 5–16, 22, 23 and substantive Data Fiduciary obligations (privacy notices, security safeguards, breach notification, children's data, retention, grievance redressal).
2. **NMC Telemedicine Practice Guidelines (2020)** & **Indian Medical Council (Professional Conduct, Etiquette and Ethics) Regulations, 2002** (administered under the National Medical Commission).
3. **MoHFW Electronic Health Record (EHR) Standards for India (2016)** & **MoHFW-DGHS Medical Record Retention Guidelines (2014)**.

---

## 2. Technical Safeguards vs. Legal Obligations

| Domain | Regulatory Requirement | Implemented Technical Safeguards | Remaining Legal / Operational Obligations |
|---|---|---|---|
| **Patient Consent** (DPDP Act Sec 6; DPDP Rules Rule 3) | Free, specific, informed, unconditional, unambiguous consent with itemized notice and easy withdrawal. | Granular per-purpose consent ledger (`consentModel`) defaulting all 7 purposes to `withdrawn` (opt-in), immutable `history`, UI controls in `PrivacyConsents.jsx`, and backend `403 CONSENT_REQUIRED` gates. | Legal counsel must draft plain-language multilingual privacy notices (English + Eighth Schedule languages as required under DPDP Rules) and appoint/publish a Data Protection Officer / grievance contact. |
| **Security Safeguards** (DPDP Act Sec 8(5); DPDP Rules Rule 6; MoHFW EHR Standards) | Reasonable security safeguards including encryption, access control, monitoring, and log retention. | `HS256` JWT + session revocation, centralized RBAC, bcrypt-12 hashing, AES-256-GCM medical document vault, immutable `auditlogs`, Helmet/CORS/rate limits/NoSQL sanitization, and encrypted backups. | Production deployment requires TLS/HTTPS termination, external KMS/secrets manager for keys, ClamAV daemon integration, and periodic VAPT/security audits. |
| **Breach Response** (DPDP Act Sec 8(6); DPDP Rules Rule 7) | Intimation to the DPBI and affected Data Principals upon a personal data breach, with log retention (min 1 year under Rules). | Immutable `auditlogs` with correlation IDs and `PERMISSION_DENIED` / `RATE_LIMIT_EXCEEDED` / `SECURITY_NOSQL_INJECTION_BLOCKED` tracking. | Establish formal Incident Response SOP, 72-hour / prompt DPBI + user notification templates, and automated SIEM alerting. |
| **Data Retention & Erasure** (DPDP Act Sec 8(7); IMC Regs 1.3.2; NMC Telemedicine 2020; DGHS 2014) | Erase personal data when purpose is no longer served unless retention is required by law. Retain clinical/telemedicine records >= 3 years (10+ years for MLCs). | `retentionLockUntil` blocks premature deletion of clinically locked reports; `/api/user/request-deletion` erases unmandated AI chats/consents while preserving clinical/payment/audit records. | Set `retentionLockUntil` automatically when a consultation is completed, configure automated post-retention purge jobs after legal review, and document medico-legal hold procedures. |
| **Patient Rights** (DPDP Act Sec 11–14; IMC Regs 1.3.2) | Right to access summary/records (72-hour turnaround under IMC Regs), correction, erasure, and grievance redressal. | `GET /api/user/export-data` (instant JSON export), `POST /api/user/update-profile` (correction), `POST /api/user/request-deletion` (erasure), `GET /api/documents/:id/download`. | Establish grievance officer workflow, parental/guardian verifiable consent flow for minors (<18 years under DPDP Act Sec 9 / Rule 10), and nominee workflow (Sec 14). |
| **Medical Record Confidentiality & Sharing** (NMC Guidelines; MoHFW EHR) | Doctor access limited to legitimate treatment relationship with patient consent. | Doctors can access patient documents/health info only when **both** a non-cancelled appointment exists AND `share_reports_with_doctor` / `share_health_info_for_appointment` consent is active. | Implement explicit teleconsultation notes/e-prescription templates displaying RMP registration number if teleconsultation is added later. |
| **Doctor Verification** (NMC Act / State Medical Councils) | Only qualified Registered Medical Practitioners may practice; credentials must be verifiable. | `doctorModel` tracks `registrationNumber`, `issuingAuthority`, `verificationStatus` (`pending`/`verified`/`rejected`/`suspended`/`expired`), `licenseExpiryDate`; only Admin (`doctors:verify`) can verify. | Admins must manually verify each doctor's registration number against the official NMC Indian Medical Register / State Medical Council registry before marking `verified` and optionally require `verificationStatus === 'verified'` before listing publicly. |
