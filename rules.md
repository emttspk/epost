# rules.md — pointer

The single authoritative rule file is [AGENTS.md](AGENTS.md). This page only lists the locks that matter most; if the two ever differ, AGENTS.md wins.

- **Accounts:** GitHub `emttspk/epost`, Cloudflare account `dd397cd2f671b5ece7e36218146efc98`, zone `epost.pk`. Never use Garden Shop, Free Seeds, Hoja, Meta, WhatsApp or any other project's resources. No fallback account.
- **Secrets:** never in Git, logs, screenshots or chat. Tokens live in Windows Credential Manager, entered through `scripts/epost-set-credential.ps1`.
- **Design:** the approved master design in `design/master/` is locked.
- **Public wording:** independent service; no Pakistan Post affiliation or integration claim; no "MO-51" text; demonstration data labelled.
- **Printing:** every label and Money Order value comes from the customer's file or profile. Physical printing is reported only with physical evidence. Money Orders match the approved reference (`docs/MONEY_ORDER_PARITY.json`); public activation stays off until print evidence and form-use confirmation exist.
- **Launch:** free access; no billing; Money Orders hidden until their gates pass. Customer accounts: see [docs/ACCOUNT_ARCHITECTURE.md](docs/ACCOUNT_ARCHITECTURE.md). See [docs/LAUNCH_CONFIGURATION.md](docs/LAUNCH_CONFIGURATION.md).
- **Registration:** controlled by the `REGISTRATION_MODE` Worker secret (closed by default); a mail API key never opens it. Mail is sent only from `mail.epost.pk`.
- **Quality:** typecheck, unit tests, build, site tests, browser/PDF suite, audit and scans pass before every push or deploy.
- **Tracking and complaints:** statuses are customer-recorded or customer-supplied with source and time; no scraping, no invented statuses, article numbers or complaint references; ePost.pk never submits a complaint. See [docs/TRACKING_ARCHITECTURE.md](docs/TRACKING_ARCHITECTURE.md).
- **Workspace (EPOST-006A):** services always in the order Labels, Money Orders, Tracking, Complaints; one account opens one private workspace (`/workspace/`, sidebar Dashboard, Labels, Money Orders, Tracking, Complaints, Shipments, Payments, Settings); old `/app/`, `/dashboard/`, `/account/` bookmarks redirect into it. Shipment summary e-mails are permanently off (owner decision); verification, welcome and recovery mail stay.
- **Isolation (EPOST-006B):** ePost.pk is fully independent. Resources, IDs and allowed hosts are fixed in [docs/PROJECT_ISOLATION.md](docs/PROJECT_ISOLATION.md); run the preflight and `scripts/epost-isolation-audit.ps1` before any deployment or Cloudflare change. One administrator: the owner's own address (never in Git). No legacy endpoint, asset or credential at runtime.
- **Single upload (EPOST-006C):** one import on the dashboard serves all four services; files stay in the browser; an account copy needs the customer's consent; importing or printing is never a dispatch; complaints only for confirmed, undelivered dispatches; no legacy label application in a build. See [docs/SHARED_BATCH_ARCHITECTURE.md](docs/SHARED_BATCH_ARCHITECTURE.md).
- **Customer experience (EPOST-006D):** one-click confirmation that is safe to repeat; identical registration answers for every address; A4 labels only unless the administrator allows the custom size; one customer-controlled selection for all modules; every record that will not print is counted with its reason; doubtful column matches are never used silently.
- **Quota:** staging and production share 100,000 database writes a day. Run `scripts/epost-quota.ps1` first; intensive tests run locally; never loop a staging suite.
- **Releases:** push only through `scripts/epost-push.ps1` from a feature branch; `main` changes by pull request only; the pre-push guard fails closed.
