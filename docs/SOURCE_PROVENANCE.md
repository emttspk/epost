# Source provenance

| Item | Value |
|---|---|
| Origin | Owner's own label printer, `D:\free seeds\garden-shop-label-printer\` |
| Origin repository / branch | parent repo `D:\free seeds`, branch `codex/garden-shop-label-printer-mvp` |
| Origin commit | `d234caf3cc6edf8f39a50ec0361ac800594c1377` (2026-12-21), no uncommitted source changes |
| Migration task | EPOST-002, 2026-12-24 |
| Authority | Owner authorization for read-only inspection and copying into independent ePost development |
| History | Not copied. This repository starts a new, independent Git history. |

The migration copied 60 owner-controlled source/test/config files verbatim plus one synthetic test baseline image, verified each by SHA-256, ran the original test suite unmodified, and only then applied minimal ePost identity changes that do not alter printed output. The full file-level manifest (original/destination hashes, exclusions and reasons) is kept with the owner's planning records: `D:\ePost\planning\EPOST-002\06_SOURCE_MIGRATION_MANIFEST.csv`.

Not migrated: the original `.git`, the GFS monitoring Worker and its Cloudflare/D1 configuration, operational documentation, historical test-evidence screenshots, an owner workbook, build output, dependencies, and any environment secrets.

Retained internal identifiers (not public-facing): storage keys and template version strings beginning `gfs-`, the `MO 51/` template folder, `mo` module names, and the printed `FS-` reference prefix and default sender footer — these affect printed output or stored-data compatibility and are scheduled for an explicit, tested change in EPOST-004.
