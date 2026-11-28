# sv_online Security Audit

**Project:** `/Users/nidhiboda/Desktop/ASHTAPRADHAN/svonline/sv_online`  
**Type:** Node.js / Express (CommonJS)  
**Audit date:** 2026-11-27  
**Scope:** Static code/config review of repository files (excluding `node_modules` behavior except dependency manifest). No runtime penetration test executed.

## Executive Summary

`sv_online` has **critical security exposure**. It is an Express API with no authentication/authorization layer on most routes, widespread SQL injection via string-concatenated queries, plaintext credential handling, hardcoded production database credentials committed in config, dangerous file/command operations, and insecure deployment defaults (binds `0.0.0.0`, HTTPS cert paths hardcoded, debug/logging leaks). The project also contains committed secrets/history artifacts (`config/config.json`, `.history/`, DB dumps/backups).

**Overall risk:** Critical.

## Findings

| ID | Severity | Area | Finding | Evidence |
|---|---|---|---|---|
| A01 | Critical | Secrets management | Hardcoded DB credentials committed in config. | `config/config.json` contains DigitalOcean host, username `svonline`, password `svonline@2255` for import/export DB. |
| A02 | Critical | Secrets exposure | DB backups/dumps/history committed in repo, likely containing sensitive data/schema and secret history. | `config/backups/*.sql`, `db.sql`, `data.sql`, `dump.sql`, `.history/**` tracked in repo. |
| A03 | Critical | Authentication | No auth middleware protects API routes; most endpoints are publicly callable. | `routes/index.js`, `routes/sync_data.js` expose admin/student/box/file/command endpoints with no auth checks. `index.js` mounts routers directly. |
| A04 | Critical | Authorization | No role/ownership checks; any caller can invoke admin/student destructive operations. | `routes/index.js` includes add/edit/delete course/subject/note/video/quiz, admin login, box details, wifi/shutdown/reboot; controllers trust request data. |
| A05 | Critical | SQL injection | Raw SQL built by string concatenation with user input in many endpoints. | `controllers/student.js:39,48,67,148,164,219,232,666`; `controllers/quiz.js:13,27,173,342,372,382,394,406,410,570,760,911,927`; `controllers/DbController.js:18,60,269,324,400,433,459,467,480,494`; `controllers/copyFile.js:10`; etc. |
| A06 | Critical | Password security | Passwords handled/stored/compared as plaintext; login/change password accept plaintext via GET query/body. | `student.login` uses `student_password` query and SQL compare (`controllers/student.js:35-45`); `change_pwd/f_change_pwd` update plaintext password (`student.js:177-215`); `admin_login` compares plaintext (`quiz.js:906-921`); `add_box_details` stores `f_password` (`quiz.js:950-965`). |
| A07 | Critical | Sensitive data exposure | Login/profile APIs return full DB rows, potentially including password/hash/unique_id/token fields. | `student.login` returns `callback1` row (`student.js:86,98,122`); `f_login` returns franchise row (`student.js:244,249,260`); `get_profile` returns `studentData` row (`student.js:391+`). |
| A08 | Critical | Command execution / OS control | Unauthenticated endpoints execute privileged OS commands and Python scripts. | `controllers/commands.js` executes `sudo chmod 644`, writes WPA config, shutdown/reboot, spawns python; `controllers/temperature.js` executes `vcgencmd`, `sudo reboot`, systemctl disable, spawns python. Routes exposed in `routes/index.js:160-162`, `routes/sync_data.js:21-33`. |
| A09 | High | Command injection / unsafe config write | WiFi credentials written into shell/config context without strict validation/escaping; SSID/password can inject config content. | `controllers/commands.js:8-60` builds `wpaSupplicantConfig` with raw `ssid`/`password` and writes to `/etc/wpa_supplicant/wpa_supplicant.conf`. |
| A10 | High | Path traversal / arbitrary file write | Download endpoint writes files using URL path segments without sanitization; attacker-controlled URL can escape target dir via `../`. | `controllers/download_file.js:6-48` builds `outputPath` from URL segments and writes stream; no host allowlist, no path normalization boundary check. |
| A11 | High | SSRF | Server fetches arbitrary user-supplied URL. | `controllers/download_file.js:22-46` `https.get(url, ...)` where `url` comes from query. |
| A12 | High | Insecure file upload | Upload handling is inconsistent and risky: legacy `/upload` writes to hardcoded Windows path `G:/uploads/`, uses `express-fileupload`; other uploads trust original filenames/extensions insufficiently. | `index.js:53-72` writes `G:/uploads/` with `file.mv`; `controllers/upload.js` stores original filename for notes and weakly normalizes video name; no MIME/type allowlist enforcement beyond multer for some paths; no antivirus/content checks. |
| A13 | High | Missing access control on file/data sync endpoints | DB sync/copy/download endpoints exposed without auth; can trigger data export/import/file copy. | `routes/index.js:25-46`, `routes/sync_data.js:16-33`; `controllers/DbController.js`, `copyFile.js`, `add_data_to_box*.js`. |
| A14 | High | Insecure transport / deployment assumptions | App listens on `0.0.0.0` with hardcoded Let's Encrypt cert paths; no HTTP->HTTPS redirect in app; hardcoded internal base URL. | `index.js:103-134`; `controllers/add_data_to_box.js:36-45` hardcoded `https://kashtomiseswsaumilconxole.com:3003/api/`. |
| A15 | High | CORS misconfiguration | CORS enabled globally with `cors()` and also manual CORS headers for a hardcoded origin; confusing/overly permissive posture. | `index.js:24,74-82` uses `app.use(cors())` and `Access-Control-Allow-Origin: http://localhost:63342` on all routes. |
| A16 | High | Information disclosure / verbose errors | SQL errors and internal messages returned to clients; console logs include queries, credentials/context objects, responses. | `controllers/common.js` logs queries and callbacks including errors; many controllers `res.json(callback)`/return `error.message`; `index.js` error handler exposes err in development. |
| A17 | High | Vulnerable/outdated dependencies | Very old dependencies with known security risk surface; deprecated/unmaintained packages. | `package.json`: `express@4.16.4`, `mysql`, `request`-era patterns, `nodemon` in deps, `sha1`, `node-cron`, old `firebase-admin`, `pkg`, etc. No lockfile audit evidence here, but versions are old. |
| A18 | High | Input validation missing | Most endpoints do not validate type, length, format, range, or required fields before DB/file/system operations. | Broadly across controllers; examples: IDs parsed/not parsed then interpolated; file names, URLs, SSID/password, usernames. |
| A19 | Medium | Insecure direct object/reference patterns | Endpoints accept IDs and return/update/delete records without ownership checks. | `student.get_profile`, `get_attendance_report_by_student`, quiz/course/subject/video/note operations. |
| A20 | Medium | Unsafe password reset / device binding | Password reset and device checks rely on username+unique_id with no OTP/token/expiry/rate limit; reset endpoints are GET. | `controllers/student.js:142-215`, routes `/api/change_pwd`, `/api/f_change_pwd`, `/api/check_device_for_reset_pwd`. |
| A21 | Medium | Mass assignment / over-trusting request body | Controllers insert/update many fields directly from request bodies. | `quiz.add_*`, `student.add_student*`, `add_box_details`, etc. |
| A22 | Medium | DoS/resource exhaustion | No rate limiting, no request size limits tuned globally except some upload limits; expensive queries/endpoints unauthenticated. | `index.js` no rate limiter/helmet; upload limits 50MB in express-fileupload and 500MB video multer (`upload.js:4`). |
| A23 | Medium | Insecure logging | Logs may contain passwords, tokens, PII, full request bodies, SQL queries. | `commands.js` logs wifiCredentials; `student.js/quiz.js/common.js` log sensitive objects/queries. |
| A24 | Medium | Poor secret/config hygiene | `config/config.json` loaded directly; env vars not used; TLS/private key path hardcoded. | `config/config.js`, `index.js:119-127`. |
| A25 | Medium | File/path handling bugs | `copyFile.download_files` uses `download_files` before defined in some flows? also path building and missing error handling; `DbController.delete_data` references undefined `next`/`errorJsonObject` in some branches. | `controllers/copyFile.js`, `controllers/DbController.js:181-220`. Potential reliability/security issues. |
| A26 | Medium | Unauthenticated operational endpoints | `/api/reboot`, `/api/shut_down`, `/api/add_wifi_cred`, `/api/update_database*`, `/api/copy_file`, `/api/download*` are high-impact. | `routes/index.js`, `routes/sync_data.js`. |
| A27 | Low | Repo hygiene / attack surface | `node_modules`, `.history`, backups, SQL dumps, generated artifacts committed; increases secret leakage and supply-chain risk. | Repo root listing includes `node_modules`, `.history`, backups, dumps. |

## High-Risk Attack Paths

1. **Unauthenticated SQL injection -> DB compromise:** Any public endpoint taking query/body params concatenated into SQL can be abused for data extraction/modification. Login/password endpoints are especially exposed.
2. **Unauthenticated command execution/config tamper:** `/api/add_wifi_cred`, `/api/shut_down`, `/api/reboot`, temperature/access-point endpoints can disrupt device or alter network config.
3. **Arbitrary file write/SSRF via download endpoints:** `/api/download` fetches attacker URL and writes to disk using URL-derived path.
4. **Credential leakage:** committed DB creds and backups/dumps can be used directly if repo is exposed.
5. **Account takeover / privacy leak:** plaintext passwords, GET password params, full-row responses, no rate limiting.

## Immediate Priorities

1. **Remove/rotate committed secrets** and purge sensitive files from git history where required.
2. **Add authentication + authorization** before any sensitive route.
3. **Eliminate SQL injection** by using parameterized queries everywhere.
4. **Disable/remove dangerous unauthenticated endpoints** (`reboot`, `shutdown`, `add_wifi_cred`, raw DB sync/copy/download) until secured.
5. **Fix file download/upload path validation** and SSRF protections.
6. **Move secrets to environment variables** and stop logging sensitive data.

## Notes / Limitations

- This audit is static and evidence-based from source inspection; not all runtime paths were executed.
- `node_modules` was not audited line-by-line; dependency risk is called out from manifest/age.
- Some files appear legacy/duplicated (`add_data_to_box1.js`, `.history/*`, SQL dumps). Legacy files still increase risk if deployed or leaked.
- Fixes must preserve device/box workflows; several endpoints appear operationally sensitive for Raspberry Pi/box management.
