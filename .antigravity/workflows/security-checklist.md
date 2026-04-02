# Security Checklist — OneBrain

## Before Every Commit
- [ ] No hardcoded IPs in production code (use env vars)
- [ ] No secrets in source (CSRF tokens, API keys)
- [ ] File ops use safe_path() canonicalization
- [ ] Git commit requires explicit file list (no -A)
- [ ] CSP in tauri.conf.json is restrictive
- [ ] Debug bridge gated by ONEBRAIN_DEBUG env

## Before Every Release
- [ ] cargo check — zero errors
- [ ] Console errors — zero in production
- [ ] M47 adversarial review — all CRIT/HIGH fixed
- [ ] Dependencies audited — no known CVEs
- [ ] Capabilities minimal — no fs:read-all/write-all
