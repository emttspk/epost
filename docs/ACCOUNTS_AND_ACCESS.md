# Accounts and access

Identifiers only. Never add passwords, tokens, OAuth codes, cookies or session data.

| Purpose | Account / resource | Credential reference (Windows Credential Manager) |
|---|---|---|
| Source repository | `emttspk/epost` (public by owner approval, 2026-12-25) | `ePost/github-fine-grained-token` |
| Cloudflare read-only | account `dd397cd2f671b5ece7e36218146efc98`, zone `epost.pk` | `ePost/cloudflare-EPOST-CF-READ` |
| Cloudflare deployment | same account and zone | `ePost/cloudflare-EPOST-CF-DEPLOY` (do not create yet) |
| Manual dashboard sign-in | profile named in `D:\ePost\PRIVATE_IDENTITY.md` | the owner's browser only; never read by tools |

The GitHub account `gardenshop` and repository `gardenshop/freeseeds` are **not** ePost resources. Do not use `gh auth login` for ePost: on this machine it may replace the other project's stored login.

See `BROWSERLESS_ACCESS.md`, `CREDENTIAL_ROTATION.md`, `DEPLOYMENT_GUARDRAILS.md`, `ONBOARDING_NEW_AGENT.md`.
