# Source provenance

| Item | Value |
|---|---|
| Origin | Owner's own earlier label printer (private project) |
| Origin commit | `d234caf3cc6edf8f39a50ec0361ac800594c1377` (2026-12-21), no uncommitted source changes |
| Migration task | EPOST-002, 2026-12-24 |
| Authority | Owner authorization for read-only inspection and copying into independent ePost development |
| History | Not copied. This repository starts a new, independent Git history. |

The migration copied 60 owner-controlled source/test/config files verbatim plus one synthetic test baseline image, verified each by SHA-256, ran the original test suite unmodified, and only then applied minimal ePost identity changes that do not alter printed output. The full file-level manifest (original/destination hashes, exclusions and reasons) is kept with the owner's planning records: `D:\ePost\planning\EPOST-002\06_SOURCE_MIGRATION_MANIFEST.csv`.

Not migrated: the original `.git`, the GFS monitoring Worker and its Cloudflare/D1 configuration, operational documentation, historical test-evidence screenshots, an owner workbook, build output, dependencies, and any environment secrets.

In EPOST-002A the legacy default sender, the generated `FS-` reference and the `gfs` identifiers were removed: every printed value now comes from the upload or the sender profile. The `MO 51/` template folder and `mo` module names remain.
