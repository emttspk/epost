# ePost.pk — Accounts and Access (permanent project record)

This file records **which accounts belong to ePost.pk**. It contains identifiers only. It must never contain passwords, API tokens, OAuth codes, cookies or session data.

| Purpose | Account / resource |
|---|---|
| Source repository | `https://github.com/emttspk/epost.git` (GitHub account `emttspk`), branch `main`, must be **private** |
| Cloudflare account | `dd397cd2f671b5ece7e36218146efc98` (separate ePost account) |
| Domain / DNS zone | `epost.pk` (in the ePost Cloudflare account; DNS already configured by the owner) |
| Browser profile for dashboard sign-in | the owner Chrome profile (named in local owner notes) |

## Isolation rule

ePost.pk is independent. Do **not** use, read or mix credentials, sessions, repositories, Cloudflare accounts, databases or bindings of Garden Shop, Free Seeds / Get Free Seeds, SeedExpress or Hoja. In particular the GitHub account `gardenshop` and the repository `gardenshop/freeseeds` are not ePost resources.

## Browserless access (CLI)

Credentials are stored in the operating-system keyring or in untracked local environment variables — never in this repository.

### GitHub (`gh` + `git`)

```powershell
gh auth login --hostname github.com --git-protocol https --web   # sign in as emttspk (device code; one-time)
gh auth switch --user emttspk                                     # if several accounts are configured
gh auth status                                                    # must show: Active account emttspk
gh repo view emttspk/epost --json visibility                      # must be PRIVATE before any push
```

Non-interactive alternative: create a fine-grained personal access token on the `emttspk` account limited to the `emttspk/epost` repository (Contents: read/write, Metadata: read) and run `gh auth login --with-token` once; gh stores it in the keyring.

### Cloudflare (`wrangler`)

Create an **API token** in the ePost Cloudflare account (My Profile → API Tokens) scoped to account `dd397cd2f671b5ece7e36218146efc98` and zone `epost.pk` only, with the minimum permissions a given task needs. Store it only as user environment variables (or a gitignored `.dev.vars`):

```powershell
[Environment]::SetEnvironmentVariable("CLOUDFLARE_ACCOUNT_ID", "dd397cd2f671b5ece7e36218146efc98", "User")
[Environment]::SetEnvironmentVariable("CLOUDFLARE_API_TOKEN", "<paste token>", "User")
npx wrangler whoami    # must list account dd397cd2f671b5ece7e36218146efc98 only
```

Before any Cloudflare command: confirm `wrangler whoami` shows the ePost account, not a Garden Shop / Free Seeds account. Resource creation, deployment and DNS changes require a separately approved task.

## Pre-push / pre-deploy checklist

1. `gh auth status` → active account `emttspk`.
2. `git remote -v` → only `https://github.com/emttspk/epost.git`.
3. `gh repo view emttspk/epost --json visibility` → `PRIVATE`.
4. Secret / customer-data scan clean; tests and build green.
5. `wrangler whoami` → ePost account only (deploy tasks only).
