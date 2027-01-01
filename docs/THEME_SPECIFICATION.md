# Theme: airmail (EPOST-THEME-002) — protected

Owner approval 2027-01-01: "A's label-roll layout" combined with "C's conveyor animation" in red, blue, navy and white, keeping the ePost logo identity. Change only with the owner.

## Colours

| Use | Value |
|---|---|
| Navy (text, hero, sidebar) | `#0a284e` |
| Action red (buttons; white text) | `#c22237` |
| Airmail red / blue (stripe, accents) | `#d7263d` / `#1f5aa6` |
| Canvas | `#f7f8fb` |

Status colours (delivered, pending, returned) keep their meaning. The stripe is on public pages (top) and under the workspace bar.

## Home hero and animation

- Sources: `site/scene.css` (motion and layout) and the markup in `scripts/build-pages.mjs`. CSS and inline SVG only: no script, video, library or image request.
- Sequence (10 s loop): upload file, print labels (label leaves the printer), label onto the parcel, dispatch by van, track shipment. Sample data only, marked SAMPLE.
- The still picture is the default. Motion applies only under `prefers-reduced-motion: no-preference`, with a Pause animation control. No JavaScript is needed.
- Phones (760 px and below) use the compact layout; the animation is never hidden.

## Logo and icons

Original green files stay in `public/assets`. Navy and red copies (`*-navy*`) are made by `scripts/make-theme-assets.mjs`.

## Never changed by a theme

Label and Money Order engines, PDF geometry, print CSS, barcodes, commission and Worker logic ([PRINTING_SPECIFICATION.md](PRINTING_SPECIFICATION.md)).

## Checks

`tests/site-smoke.mjs` S17 (phone animation, pause, reduced motion, clipping), S12 (overflow), S13 (accessibility). Device emulation is not a physical phone test.
