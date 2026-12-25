# AGENTS.md — ePost.pk permanent instructions

Authoritative instructions for every person or AI agent working in this repository. Read this file and run the identity preflight **before every GitHub or Cloudflare operation**. It holds identifiers only. Never store passwords, access tokens, private keys, session cookies or recovery codes here or anywhere in the repository.

## Identity

| Item | Value |
|---|---|
| Brand | ePost.pk (independent software; not affiliated with Pakistan Post) |
| Products | Labels and Money Orders (now); Tracking and Complaints (planned, not implemented) |
| Workspace | `D:\ePost\` — application `D:\ePost\epost-app\` |
| GitHub owner / repository | `emttspk` — `https://github.com/emttspk/epost.git` (visibility: see *Repository visibility*) |
| Cloudflare account | `dd397cd2f671b5ece7e36218146efc98` |
| Zone / dashboard | `epost.pk` — https://dash.cloudflare.com/dd397cd2f671b5ece7e36218146efc98/epost.pk |
| Owner's browser profile for manual dashboard work | recorded locally in `D:\ePost\PRIVATE_IDENTITY.md` (not published) |

## Isolation

Do not access, modify or deploy anything belonging to Garden Shop (`gardenshop/freeseeds`), Garden Shop Label Printer, Free Seeds, SeedExpress or Hoja: no repositories, databases, Workers, tokens, DNS, authentication profiles, Git credentials or WhatsApp/Meta systems. The original project `D:\free seeds\` stays unchanged. Never switch or edit the machine-wide GitHub or Cloudflare login. There is no fallback account: if ePost access is missing, stop and report it.

## Approved tools and browserless policy

- Git and GitHub: `git` with the repository-local helper; GitHub CLI only through `scripts\epost-gh.ps1`.
- Cloudflare: Wrangler only through `scripts\epost-wrangler.ps1`; API calls with the ePost token.
- Browser use is limited to the owner creating or revoking tokens and giving consent. Never read or export Chrome cookies, saved passwords or browser session tokens.
- Do not run `gh auth login`, `gh auth switch`, `wrangler login` or `git config --global`.

## Credentials

Stored in Windows Credential Manager and injected only while a command runs: `ePost/github-fine-grained-token`, `ePost/cloudflare-EPOST-CF-READ`, `ePost/cloudflare-EPOST-CF-DEPLOY` (not created yet). No global API keys. See `docs/BROWSERLESS_ACCESS.md` and `docs/CREDENTIAL_ROTATION.md`. An agent may use them only for a task the owner has authorized that needs them. Never print a token value and never ask the owner to paste one into a chat.

## Preflight

The git preflight reports three separate things and never treats one as another: **identity** (who the token is), **account permission** (informational) and **token write access** (a `git push --dry-run` that GitHub authorizes with the token). A push is proven only by `scripts\epost-git-verify-push.ps1` (remote SHA equals local SHA).

```powershell
.\scripts\epost-preflight.ps1            # GitHub and Cloudflare
.\scripts\epost-git-preflight.ps1 -ForPush
.\scripts\epost-cloudflare-preflight.ps1 -Environment staging -Purpose read
```

A failed preflight forbids the operation.

## Repository visibility

The EPOST-002A-FINAL task requires the repository to be **private** before any push. The chat approval of 2026-12-25 to allow public is superseded until the owner states one rule again; `PublicRepositoryApproved` in `scripts/lib/EPost.Common.psm1` stays `$false` and the push preflight fails on a public repository. Whatever the visibility, never commit personal e-mail addresses, phone numbers, CNICs, customer files, real records, credentials or unreviewed operational documents, and scan every outgoing commit.

## Deployment authorization

No deployment, DNS change, route activation, resource creation or subscription without the owner's explicit approval for that specific action. See `docs/DEPLOYMENT_GUARDRAILS.md`. Never force-push or rewrite remote history. `main` is updated only after owner review.

## Printing engine requirements

- Every variable value printed on a label comes from the customer's uploaded file or the customer's sender profile. No hardcoded sender, recipient, address, contact, amount, reference, article number or business identity, and no silent fallback.
- Never generate official tracking or article numbers. Internal IDs do not appear on labels.
- A missing required value blocks printing with a clear message; a missing optional value is left blank.
- Preserve the approved sizes, offsets, 18-up imposition, calibration and money-order front/back alignment (`test-evidence/approved-label-layout.png` and the audits in `tests/`). Change geometry only with owner approval.
- No CNIC in label fields or sender profiles; the money-order CNIC stays session-only.
- Uploaded files are untrusted data: never execute macros or formulas.
- Money-order form output is not cleared for public release.

## Testing and output

Use fictional records only. All test output stays under `D:\ePost\` (default `D:\ePost\epost-app-test-workspace\`). Never write to `D:\free seeds\` or `F:\Garden-Shop-Label-Printer-Workspace\`. Development servers bind to `127.0.0.1` only.

## Protected protocols (change only with the owner)

This file, `docs/*`, `scripts/*`, `.github/CODEOWNERS` and `tests/protocol-guard.test.ts` are protected: `CODEOWNERS` requires the owner's review and the guard test fails if the identities, the browserless/no-fallback rules or the access scripts drift. Do not weaken the guard test to make a change pass. `rules.md` does not exist; AGENTS.md is the single rule file.

## Progress reporting

Short pulses: Task | Progress % | Current activity | Test result | Blocker | Next action. Percentages are computed from verified acceptance gates only, never estimated.

## Launch policy

The product is a private development build. No public launch, payments or subscriptions until the owner approves them.
