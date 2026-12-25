# Browserless access runbook

Day-to-day work needs no browser. The owner uses one only to create the tokens.

## One-time setup (owner, in a normal PowerShell window)

1. Repository visibility: public, approved by the owner on 2026-12-25 (no action needed).
2. **GitHub token**: Settings → Developer settings → Fine-grained personal access tokens. Resource owner `emttspk`; repository access *Only select repositories* → `epost`; permissions *Contents: Read and write*, *Metadata: Read-only*; expiry 90 days.
3. **Cloudflare token `EPOST-CF-READ`** (dashboard of account `dd397cd2f671b5ece7e36218146efc98` → API Tokens → Custom token):
   - Zone: *Zone Read*, *DNS Read*, *Zone Settings Read*, *SSL and Certificates Read* — zone resources: only `epost.pk`.
   - Account: *Workers Scripts Read*, *Cloudflare Pages Read*, *D1 Read*, *Workers R2 Storage Read* — account resources: only the ePost account.
   - Expiry 90 days. Never use the Global API Key.
4. Store both (masked popup window):

```powershell
cd D:\ePost\epost-app
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\epost-set-credential.ps1 -Name github
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\epost-set-credential.ps1 -Name cf-read
```

## Every session

```powershell
.\scripts\epost-git-setup.ps1              # once per clone; repository-local settings only
.\scripts\epost-preflight.ps1
git push -u origin <branch>                # after: .\scripts\epost-git-preflight.ps1 -ForPush
.\scripts\epost-gh.ps1 repo view emttspk/epost --json visibility
.\scripts\epost-wrangler.ps1 whoami
```

## How isolation works

- `gh` runs with its own `GH_CONFIG_DIR` (`D:\ePost\.auth\gh`) and receives the token in `GH_TOKEN` for that call only.
- Repository-local git settings clear inherited credential helpers and answer only for `emttspk/epost`; otherwise git is told to quit.
- Wrangler runs with its own `XDG_CONFIG_HOME`, explicit token and account ID, and a read-only command list.
- No machine-wide setting or other project's login is changed.

## Limits

Any program running as this Windows user can read Credential Manager entries. The preflights protect against mistakes, not against malicious software on the machine.
