# sv_online Security Remediation Checklist

**Project:** `/Users/nidhiboda/Desktop/ASHTAPRADHAN/svonline/sv_online`  
**Source audit:** `SECURITY_AUDIT.md`  
**Date:** 2026-11-27

## Status Legend
- `[x]` Done
- `[~]` In progress / partial
- `[ ]` Pending
- `[!]` Blocked / needs decision

## Phase 0 — Triage & Safety
- [!] **P0.1 Rotate exposed secrets**: rotate DigitalOcean DB credentials and any keys/tokens in dumps/history; review access logs. *(Operational; requires infra/owner access)*
- [~] **P0.2 Remove secrets from git history**: removed `config/config.json` from index and added `config/config.example.json`; `.gitignore` blocks secrets/artifacts. **Still required:** git-history purge and review/remove committed backups/dumps/`.history`/`node_modules` if sensitive. *(Requires history-rewrite decision)*
- [x] **P0.3 Create security audit report**: documented findings in `SECURITY_AUDIT.md`.
- [x] **P0.4 Create remediation checklist**: this file.

## Phase 1 — Immediate Code Hardening (start now)
- [x] **P1.1 Stop tracking secrets/artifacts**: updated `.gitignore`; added `.env.example` and `config/config.example.json`; untracked `config/config.json`.
- [x] **P1.2 Move DB config to environment variables**: `config/config.js` loads env/.env and env-based DB/admin/security settings; no hardcoded secrets required.
- [x] **P1.3 Add baseline security middleware**: Helmet, disabled `x-powered-by`, env CORS allowlist, body limits, rate limiting, trust proxy.
- [x] **P1.4 Reduce error/log leakage**: sanitized prod errors; DB helpers log codes only; removed some sensitive fields from auth responses.
- [x] **P1.5 Secure dangerous operational endpoints**: added `controllers/security.js` `requireAdminKey`; gated reboot/shutdown/wifi/db sync/copy/download/access-point/sync routes.
- [x] **P1.6 Fix path traversal/SSRF in download endpoint**: HTTPS+host allowlist, safe segments, path boundary check, timeout.
- [x] **P1.7 Harden upload handling**: random filenames, ext/MIME allowlist, size limits, ensured dirs, removed legacy hardcoded `/upload` write.
- [~] **P1.8 Fix obvious SQL injection hotspots**: parameterized/validated critical auth and ID-based queries in `student.js`, `quiz.js`, `copyFile.js`, `common.js`/`admin_common.js`. **Remaining:** many string-concatenated queries in `DbController.js`, `add_data_to_box*.js`, `item.js`, `temperature.js`, `syncData.js`, legacy code.

## Phase 2 — Authentication & Authorization
- [~] **P2.1 Design auth model**: JWT Bearer for student/franchise/admin; env flags `AUTH_REQUIRED`, `JWT_SECRET`, `LEGACY_PLAINTEXT_PASSWORDS`. Device/box token model pending.
- [x] **P2.2 Add authentication middleware**: global middleware; default-deny when `AUTH_REQUIRED=true`.
- [~] **P2.3 Add authorization/role checks**: role guards expanded on content/student/admin routes; legacy endpoint matrix still needs full review.
- [~] **P2.4 Secure password flows**: bcrypt + legacy upgrade; POST login/change/reset endpoints added; reset token enforced when `AUTH_REQUIRED=true`; login rate limiting added. Persistent token store/OTP/email pending.
- [~] **P2.5 Prevent sensitive data exposure**: password fields removed from key responses; full DTO coverage pending.
- [~] **P2.6 Add audit logging**: basic security event logging; persistent redacted audit trail pending.

## Phase 3 — Data & Query Safety
- [~] **P3.1 Eliminate all SQL injection**: parameterized helpers in `common/admin_common`; disabled raw `delete_direct`; patched key flows in `student.js`, `quiz.js`, `copyFile.js`, `item.js`, `syncData.js`, key `DbController.js`, `add_data_to_box*.js` hotspots. **Remaining:** full legacy sweep in `DbController.js`, `add_data_to_box*.js`, others.
- [~] **P3.2 Input validation schema**: ad-hoc validation for critical IDs/auth/download/upload/wifi/reset; centralized schema validation pending.
- [~] **P3.3 ID/type enforcement**: parseInt/allowlist checks in touched endpoints; full coverage pending.
- [!] **P3.4 DB least privilege**: operational/DB admin task; requires DB owner.
- [!] **P3.5 Migration/backup security**: operational task; requires infra/backup owner.

## Phase 4 — File/Command/Network Hardening
- [~] **P4.1 Command execution review**: dangerous endpoints admin-key gated/disabled by default; SSID/password validation in `commands.js`; sanitized command errors. Full exec/spawn allowlist refactor pending.
- [~] **P4.2 Network hardening**: env host/port/trust proxy/CORS; TLS env with HTTP fallback.
- [x] **P4.3 SSRF egress controls**: download host allowlist, HTTPS-only, DNS lookup private-IP blocking, timeout.
- [~] **P4.4 Upload storage isolation**: random names/ext+MIME checks/size limits; isolation/content sniffing/AV pending.
- [~] **P4.5 Rate limit / abuse protection**: global rate limit + login/reset rate limiting. Lockout/captcha pending.

## Phase 5 — Dependency & Operational Security
- [!] **P5.1 Dependency upgrade plan**: `npm audit` reports many existing vulns; major upgrades require compatibility testing. *(Needs dedicated upgrade pass)*
- [!] **P5.2 Remove committed `node_modules` and generated artifacts**: `node_modules`/artifacts present in repo; removal needs history/size decision.
- [ ] **P5.3 Secrets scanning in CI**: pending.
- [ ] **P5.4 Security tests**: pending.
- [!] **P5.5 Monitoring & incident response**: operational playbook/alerting requires owner/infra.

## Work Log
- 2026-11-27: Audit completed; checklist created; starting Phase 1 code hardening.
- 2026-11-27: Added env-based config loading, `.env.example`, `config/config.example.json`; expanded `.gitignore`; removed `config/config.json` from git index.
- 2026-11-27: Added baseline security middleware (helmet, env CORS, body limits, rate limiting), sanitized error/log behavior, and env-gated admin key for dangerous routes.
- 2026-11-27: Hardened download endpoint against SSRF/path traversal; hardened upload filename/size handling; removed hardcoded legacy `/upload` disk write.
- 2026-11-27: Patched critical SQL injection hotspots in `student.js`, `quiz.js`, `copyFile.js`, `common.js`/`admin_common.js` identifier validation; added parameterized query helper. Full SQLi cleanup remains pending.
- 2026-11-27: Added `helmet` and `express-rate-limit` to `package.json`. P0.1/P0.2 remain operational/history-rewrite blockers.
- 2026-11-27: Phase 2 started: JWT auth middleware (`controllers/auth.js`), auth env flags, bcrypt+legacy-upgrade password flow, token issuance on student/franchise/admin login, sanitized profile/login responses, student self-access check.
- 2026-11-27: Phase 2/3/4 continued: role guards on admin/content-mutation routes, parameterized/validated hotspots in `item.js`, `syncData.js`, parts of `DbController.js`, reduced command error leakage in `temperature.js`. Large legacy SQLi/command/validation surfaces remain.
- 2026-11-27: Completed actionable code hardening pass: route role guards expanded, basic security event logging, WiFi input validation/error sanitization in `commands.js`, checklist updated with blocked operational items (secret rotation/history purge, DB least privilege, backups, dep upgrades, CI/tests/IR). Remaining non-operational code work: full SQLi sweep, centralized validation, reset token/OTP flow, full DTO redaction, endpoint auth matrix, cert/env network hardening.
- 2026-11-27: Further pass: password reset token endpoints, reset token enforcement when `AUTH_REQUIRED=true`, TLS env config, more SQLi fixes in `DbController.js`. Blocked/operational items remain `[!]`.
- 2026-11-27: "All code" pass: login/reset rate limiting, POST login support, SSRF DNS/private-IP checks, raw `delete_direct` disabled, insert_multiple_rows table/field validation, more SQLi/role-guard hardening. Remaining code: full SQLi sweep, centralized validation, full endpoint auth/DTO matrix, persistent reset/lockout, exec allowlist refactor, upload isolation/content sniffing, dep upgrades/tests.