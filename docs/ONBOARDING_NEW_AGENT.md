# Onboarding a new agent or developer

1. Read `AGENTS.md`.
2. `cd D:\ePost\epost-app`, then `npm ci`, `npm test`, `npm run build`.
3. Read `docs/ACCOUNTS_AND_ACCESS.md` and `docs/BROWSERLESS_ACCESS.md`. Confirm the owner has authorized your task to use the ePost credentials.
4. `.\scripts\epost-git-setup.ps1` then `.\scripts\epost-preflight.ps1`. If it fails, stop and report which check failed; do not work around it.
5. Read-only verification: `.\scripts\epost-gh.ps1 repo view emttspk/epost`, `.\scripts\epost-wrangler.ps1 whoami`, `git remote -v`.
6. Work on a branch. Do not merge to `main`, push, or deploy beyond what the owner approved.
