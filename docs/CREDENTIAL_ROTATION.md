# Secret storage, rotation, revocation and recovery

- Storage: Windows Credential Manager (generic credentials named in `ACCOUNTS_AND_ACCESS.md`), per Windows user. Nothing is stored in files, Git, scripts or logs.
- Retrieval: only through `scripts/lib/EPost.Common.psm1`, at the moment a command runs.
- Expiry: 90 days for every token. Record only the expiry date (never the value) here:

| Token | Created | Expires |
|---|---|---|
| GitHub fine-grained | not created | — |
| EPOST-CF-READ | not created | — |
| EPOST-CF-DEPLOY | not created | — |

**Rotate**: create the new token → `.\scripts\epost-set-credential.ps1 -Name <github|cf-read|cf-deploy>` → `.\scripts\epost-preflight.ps1` → revoke the old token.

**Revoke (suspected leak)**: revoke at GitHub / Cloudflare first, then `.\scripts\epost-set-credential.ps1 -Name <name> -Remove`, then review the audit logs.

**Recovery (new machine or lost entry)**: tokens are never backed up. The owner creates new ones and stores them with the same command. Account recovery codes stay with the owner, outside this project.

**CI**: if CI is added later, use GitHub Actions encrypted secrets with a separate token.
