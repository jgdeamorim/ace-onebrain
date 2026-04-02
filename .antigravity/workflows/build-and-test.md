# Build & Test Workflow

## Steps

1. **Check Rust** — `cd src-tauri && cargo check`
2. **Build frontend** — `npx vite build`
3. **Build Tauri** — `npx tauri build`
4. **Launch** — `ONEBRAIN_DEBUG=1 DISPLAY=:0 ./src-tauri/target/release/onebrain`
5. **Read token** — `TOKEN=$(cat /tmp/ob-bridge-token)`
6. **Test health** — `curl -H "Authorization: Bearer $TOKEN" http://127.0.0.1:14200/health`
7. **Test eval** — `curl -H "Authorization: Bearer $TOKEN" -X POST http://127.0.0.1:14200/eval -d "return document.title"`
8. **Check console** — `curl -H "Authorization: Bearer $TOKEN" http://127.0.0.1:14200/console`
9. **Verify zero errors** — errors must be 0, warns only in debug mode

## ACE Connection Test
```bash
TOKEN=$(cat /tmp/ob-bridge-token)
# Health
curl -H "Authorization: Bearer $TOKEN" -X POST http://127.0.0.1:14200/eval \
  -d "return (async()=>{return await window.__TAURI_INTERNALS__.invoke('ace_health')})()"
# Dashboard
curl -H "Authorization: Bearer $TOKEN" -X POST http://127.0.0.1:14200/eval \
  -d "return (async()=>{const r=await window.__TAURI_INTERNALS__.invoke('ace_dashboard',{project:'ace'});return JSON.parse(r).status})()"
```
