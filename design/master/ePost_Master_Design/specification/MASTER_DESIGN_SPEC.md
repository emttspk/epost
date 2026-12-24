# ePost.pk master design handoff

## 1. Authority and scope
The reference/ePost-master-approved.png file is the owner's exact selected green-and-gold master design. This package supplies newly generated production-candidate image assets and a static, responsive HTML/CSS interpretation. It does not change, migrate or deploy the original printer software or register customers. The new photo and logo are closely reconstructed candidates, not pixel-exact crops of the reference. Obtain owner approval on final assets before publishing. Images are generated illustrations, not documentary photographs of the business.

## 2. Locked identity and commercial hierarchy
- Brand: ePost.pk. Independent software, not affiliated with Pakistan Post.
- Main headline: **Labels, Money Orders, Tracking & Complaints**.
- Supporting line: Built for businesses using Pakistan Post.
- Supporting copy: Track shipments, follow up on delays, manage complaints and reconcile payments. Print your labels and money orders in one workspace.
- Primary gold CTA: Track shipments. Secondary outlined CTA: Lodge complaints.
- Service order: Tracking, Complaints, Labels, Money Orders. Use green-tinted cards for the first two, cream/gold-tinted cards for entry products.
- Labels and Money Orders are acquisition products; Tracking, Complaints and Payment Reconciliation are recurring-value products.
- Public wording uses the four service names only, not internal form identifiers.
- Introductory free access; no published unapproved prices or payment collection. Pricing navigation may lead to an early-access explanation until plans are approved.
- No official insignia, government endorsement, manufactured postal identifiers, or implied live postal integration.

## 3. Assets and intended placements
| File | Intended use |
|---|---|
| reference/ePost-master-approved.png | Owner-approved exact reference; do not use it as the entire production site |
| assets/brand/epost-logo.png | Transparent horizontal wordmark on light background |
| assets/hero/dispatch-workspace.png | Full-bleed right-side hero. Generated Pakistani dispatch shop, laptop, normal A4 laser printer, thermal barcode printer, parcels and sample preparation sheet |
| assets/icons/*.png | Transparent 96px UI icons, functional navigation and status graphics. Green and white variants; supplementary amber, red, blue variants |
| preview/index.html | Static offline homepage implementation preview |
| preview/styles.css | Responsive layout and CSS tokens |
| specification/design-tokens.json | Palette, typography, layout and icon semantics |
| specification/sample-dashboard.json | Explicitly synthetic demonstration records and metrics |
| licenses/LUCIDE-LICENSE.txt | License for included Lucide-derived raster icons |

Use the PNG icons directly for the offline preview and the corresponding Lucide component names if the project's chosen framework supports them. Preserve the icon license in the repository. The logo and hero image are AI-generated from the approved reference; perform final branding, authenticity and rights checks before public release. No third-party documentary photography is included.

## 4. Layout specification
Master reference is 1122 × 1402. It is an approval reference, not an instruction to lock layout to that raster size.
- Desktop content max 1480px, gutters 24px; very wide displays keep copy anchored to the content max.
- Header: 74px desktop, horizontal logo approx 211px; Products / How it works / Pricing / Help; Sign in, Start free. Pricing may refer to early access, never unapproved prices. At <=760px replace desktop nav with an accessible mobile menu in production. Static preview simplifies it to header actions.
- Hero: 39% green copy panel / 61% photo; recommended 510–620px tall. Forest background with a restrained gold curved accent. Heading Georgia bold 42–68px, near-1.0 line-height; supporting copy Arial 16–22px. Gold support line and primary CTA, white outlined secondary CTA, obvious independent-service notice. Right photo uses object-fit cover; preserve both printers and laptop; adjust crop at each target viewport. Do not put essential text into the photo.
- Service cards: 4 across desktop, 2 across mobile, 12px gap, 15px corners, >=144px height, distinct icons, service heading 21–32px Georgia. Cards and labels must remain real text and buttons/links. Green border for high-value Tracking / Complaints; gold border for print services. On mobile use two cards per row with large touch targets.
- Dashboard section: centered display heading "Your shipment and payment dashboard"; short subtitle. Dark green framed application preview, 190px sidebar (158px tablet), light data panel. Header/metrics/table/side-panels should be built as HTML/CSS, not a screenshot. Mobile: compact horizontal nav, 2x2 KPI row, horizontally scrollable table with labelled region, stacked side panels. No body-level horizontal overflow.
- Desktop dashboard lower: table approx 65%, side panel approx 35%, adaptable to tablet widths. Tables can scroll locally to protect data readability.
- Bottom: workflow ("Import shipments / Prepare & print / Book at post office / Follow up") and free early-access callout. Footer independence, help and terms/privacy placeholders to be replaced with approved linked pages.
- Breakpoints: <=1100px denser tablet; <=760px single-column hero and two-card grid; <=359px small type adjustment. Verify 320, 360, 390, 768, 1024, 1280 and 1440 widths.
- Design tokens: see JSON and CSS. CSS uses Georgia and Arial system fonts; do not download font assets without checking licenses. These approximate the reference typographic appearance, not extracted proprietary fonts.

## 5. Product behavior and routing for Codex
In production, create independent public pages and application routes after EPOST-002/003 approval; preview anchors are navigational design examples only.
| Interaction | Proposed route | Verified release behavior expected |
|---|---|---|
| Track shipments / Tracking | /tracking | Individual official link handoff; authenticated customer shipment organizer; no unauthorized live access |
| Lodge complaints / Complaints | /complaints | Customer-reviewed complaint draft and official submission handoff, reference and follow-up |
| Labels | /labels | Reuse existing verified printing engine and bulk import |
| Money Orders | /money-orders | Preserve existing verified preparation engine; release only after form requirements and acceptance checks |
| Dashboard preview | app.epost.pk/dashboard | Authenticated isolated customer's records; never another tenant's data |
| Start free | /register | Secure registration and approved free-access policy; no payments until authorized |
| Sign in | /login | Authenticate to a separate ePost account |
| Pricing | /early-access (or /pricing) | Explain introductory access; no prices not approved by owner |

Do not wire mock buttons to actual accounts or requests in this prototype. In production each button must have a truthful, verified destination. A submitted complaint is only "submitted" after an official reference is recorded. No fake complaint success state. Build feature flags so integration-dependent automation stays disabled.

## 6. Dashboard data semantics
The sample JSON is illustrative. Never use its values as real operations or marketing results. Keep shipment status separate from payment status: a delivered shipment may still have a pending payment. Each record uses a customer-supplied postal tracking number or distinctly labelled internal reference. Record booking date, aging, source/status verification time, shipment state, expected amount, recognized payment amount, returned amount, complaint reference and provenance.

Status colors and labels:
- Delivered / payment Received: pale green with dark green text.
- In transit: pale blue with dark blue text.
- Pending: pale amber with dark amber text.
- Returned: pale red with dark red text.
- Unverified/unknown: neutral grey in production; never substitute a guessed state.

Aging threshold is configurable; it is not a published official delivery SLA. Notifications should point to specific articles and source freshness, not imply the parcel is lost. Keep returned amount, receivable and payments received mutually exclusive for reconciled amounts; retain audit history. For reforwarded articles, use separate dispatch instances. Conflicting returned/paid evidence requires customer review.

## 7. Commercial and technical acceptance gates
1. Compare desktop and mobile views with exact master reference; review the recreated assets.
2. No internal form identifiers in public copy or screenshots.
3. Keep all four services; primary actions emphasize Tracking and Complaints.
4. No fake user counts, payment figures, verified integration claims, generated tracking identifiers, or official insignia. Any example data is labelled.
5. Labels/Money Orders use the verified existing engine; never alter the original Garden Shop project.
6. Feature gates for tracking automation, complaint submission, payments, form reproduction and commercial pricing. Independent customer-side organizer permitted only within applicable rights.
7. Verify keyboard navigation, visible focus, 44px target where feasible, color contrast, text alternatives, local scroll for wide tables and no clipping.
8. Compress/optimize images after owner approval with quality checks, secure hosting and responsive image sizes. Retain source PNGs.
9. Test isolated registrations, account permissions and database separation, payment feature disabled, print fidelity and mobile access.
10. Owner approval required before public deployment; no existing DNS/production project changes during design handoff.

## 8. Stage instructions
This kit informs EPOST-001 planning and EPOST-003 implementation. Copy it to a new approval baseline in D:\ePost\design\master\ after owner review. Preserve the exact original selected reference, record SHA-256 checksums and named asset paths. EPOST-001 is audit/planning only; route integration and implementation are future stages. Do not change D:\free seeds\garden-shop-label-printer or the existing Garden Shop deployment. Create a separate repository and infrastructure only after explicit stage authorization.
