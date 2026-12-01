# sv_online Production Security Checklist

> Use this before deploying `sv_online` to production. This server has been hardened for testing; production requires stricter config and operational controls.

## 1. Secrets & Config (MUST DO)
- [ ] **Rotate DB credentials** - old creds were previously in repo/config; create/rotate DB password in DigitalOcean, update `.env`.
- [ ] **Set strong secrets** in production `.env`:
  ```bash
  openssl rand -hex 32  # JWT_SECRET
  openssl rand -hex 32  # ADMIN_API_KEY
  ```
- [ ] **Set production env values**:
  ```env
  NODE_ENV=production
  HOST=0.0.0.0                # or internal interface behind reverse proxy
  PORT=3002
  TRUST_PROXY=true             # if behind nginx/caddy/load balancer
  CORS_ORIGINS=https://your-admin-domain.com,https://your-app-domain.com
  JWT_SECRET=<strong-random>
  JWT_EXPIRES_IN=7d
  AUTH_REQUIRED=true           # only after all clients send Bearer token
  LEGACY_PLAINTEXT_PASSWORDS=true  # keep true during migration, then false
  LEGACY_MD5_PASSWORDS=true         # keep true while DB/client use MD5; disable only after migration
  ADMIN_API_KEY=<strong-random>
  DANGEROUS_ENDPOINTS_ENABLED=false
  DOWNLOAD_ALLOWED_HOSTS=kashtomiseswsaumilconxole.com
  TLS_ENABLED=false            # prefer TLS at reverse proxy; true only with valid cert files
  ```
- [ ] **Do not commit** `.env`, certs, dumps, backups, `node_modules`.

## 2. Git/Secret Hygiene (MUST DO)
- [ ] Confirm `.env` and `config/config.json` are not tracked: `git ls-files .env config/config.json` should be empty.
- [ ] Purge secrets from git history if repo was ever shared (BFG/git filter-repo). Requires team coordination and force-push.
- [ ] Remove committed sensitive artifacts from repo after backup decision: `config/backups/*`, `*.sql` dumps, `.history/*`, `node_modules/` if tracked.

## 3. Network & TLS (MUST DO)
- [ ] Run behind reverse proxy (nginx/Caddy) with HTTPS.
- [ ] Restrict inbound ports; expose only 443/80 publicly, app port private.
- [ ] Set firewall/security group so DB is reachable only from app server IPs.
- [ ] Set `TRUST_PROXY=true` when behind proxy.

## 4. Database (MUST DO)
- [ ] Use least-privilege DB user (no superuser/admin for app runtime).
- [ ] Enable encrypted backups outside git; set retention and restore test.
- [ ] Verify DB connection uses TLS if supported by provider.

## 5. Auth Rollout (MUST DO CAREFULLY)
- [ ] Inventory all clients calling `sv_online` (student app, franchise app, box/device scripts).
- [ ] Confirm clients can store/send `Authorization: Bearer <token>` from login responses.
- [ ] Deploy with `AUTH_REQUIRED=false` first; monitor.
- [ ] Update clients; then set `AUTH_REQUIRED=true`.
- [ ] After password migration window, set `LEGACY_PLAINTEXT_PASSWORDS=false`.

## 6. Operational Controls (MUST DO)
- [ ] Add process manager (PM2/systemd), restart policy, logs.
- [ ] Add monitoring/alerts: uptime, 5xx rate, auth failures, CPU/disk.
- [ ] Add CI secret scan (gitleaks) and dependency audit review.
- [ ] Run `npm audit` in staging; upgrade deps in tested branch.
- [ ] Add security tests for auth, SQLi, path traversal, upload, SSRF.

## 7. Code Hardening Still Pending (Developer)
- [ ] Full SQL injection sweep: `DbController.js`, `add_data_to_box*.js`, legacy controllers.
- [ ] Centralized request validation schema (Joi/zod/express-validator).
- [ ] Full endpoint role/auth matrix + DTO redaction for all responses.
- [ ] Persistent password-reset tokens/OTP/email delivery, expiry, login throttling/lockout.
- [ ] DNS/private-IP SSRF checks, exec/spawn allowlist refactor.
- [ ] Remove committed `node_modules`/artifacts from repo.

## Quick Pre-Deploy Commands
```bash
cd /Users/nidhiboda/Desktop/ASHTAPRADHAN/svonline/sv_online
# ensure secrets not tracked
git ls-files .env config/config.json config/backups | head
# syntax check
node -c index.js
# start (use process manager in prod)
NODE_ENV=production npm start
# smoke
curl -i https://your-domain/_health
```
