// Generates the public HTML pages (committed output). Run: node scripts/build-pages.mjs
// Copy rules (AGENTS.md): four service names only, no internal form identifiers, no live-integration claims, demonstration data labelled.
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const OFFICIAL_TRACK = "https://ep.gov.pk/track.asp";
const OFFICIAL_COMPLAINTS = "https://ep.gov.pk/complaints.asp";
const logo = (cls = "", w = 211, h = 70) => `<picture><source type="image/webp" srcset="/assets/brand/epost-logo-navy-640.webp 640w, /assets/brand/epost-logo-navy-1086.webp 1086w" sizes="${w}px"><img ${cls ? `class="${cls}" ` : ""}src="/assets/brand/epost-logo-navy.png" alt="ePost.pk" width="${w}" height="${h}"></picture>`;
const icon = (name) => `<img src="/assets/icons/${name}.png" alt="" width="48" height="48">`;

// EPOST-006A permanent owner-approved service sequence (protected protocol): Labels, Money Orders, Tracking, Complaints — everywhere.
export const SERVICE_ORDER = ["labels", "money-orders", "tracking", "complaints"];
const MO_ENABLED = process.env.VITE_ENABLE_MONEY_ORDERS !== "false";
// Workspace sidebar order (owner-approved): Dashboard, the four services in sequence, then Shipments, Payments, Settings.
export const WORKSPACE_NAV = [
  ["dashboard", "/workspace/", "Dashboard", "house"],
  ["labels", "/workspace/labels/", "Labels", "printer"],
  ["money-orders", "/workspace/money-orders/", "Money Orders", "file-text"],
  ["tracking", "/workspace/tracking/", "Tracking", "map-pin"],
  ["complaints", "/workspace/complaints/", "Complaints", "message-square"],
  ["shipments", "/workspace/shipments/", "Shipments", "package"],
  ["payments", "/workspace/payments/", "Payments", "coins"],
  ["settings", "/workspace/settings/", "Settings", "settings"],
];

/** The one shell every workspace module shares: dark green sidebar, golden active item, account menu, ivory canvas. */
export function workspaceShell({ active, heading, body, flush = false }) {
  const items = WORKSPACE_NAV.map(([id, href, label, ic]) => `<a href="${href}" data-ws="${id}" title="${label}"${id === active ? ' aria-current="page"' : ""}><img class="ws-ic-off" src="/assets/icons/${ic}-white.png" alt="" width="22" height="22"><img class="ws-ic-on" src="/assets/icons/${ic}-navy.png" alt="" width="22" height="22">${label}${id === "money-orders" && !MO_ENABLED ? '<span class="ws-soon">Soon</span>' : ""}</a>`).join("");
  return `<a class="ws-skip" href="#ws-main">Skip to content</a>
<aside class="ws-side" id="ws-side" aria-label="Workspace">
  <a class="ws-brand" href="/workspace/" aria-label="ePost.pk workspace dashboard">${logo("brand-logo", 170, 56)}</a>
  <nav class="ws-nav" aria-label="Workspace navigation">${items}</nav>
  <div class="ws-side-foot">Free early access. Independent software, not affiliated with Pakistan Post. <a href="/help/">Help</a></div>
</aside>
<button class="ws-scrim" type="button" tabindex="-1" aria-label="Close menu"></button>
<div class="ws-body">
  <header class="ws-top">
    <button class="ws-menu" type="button" aria-expanded="false" aria-controls="ws-side">Menu</button>
    <h1>${heading}</h1>
    <div class="ws-account"><button type="button" aria-expanded="false" aria-haspopup="true"><span class="ws-avatar" aria-hidden="true">·</span><span class="ws-name">Account</span></button>
      <div class="ws-account-menu" hidden><p id="wsEmail"></p><a href="/workspace/plan/">Plan and usage</a><a href="/workspace/settings/">Account settings</a><a href="/admin/" id="wsAdmin" hidden>Administration</a><a href="/">ePost.pk home</a><button type="button" id="wsSignout">Sign out</button></div></div>
  </header>
  <main id="ws-main" class="ws-main${flush ? " ws-flush" : ""}">
${body}
  </main>
</div>`;
}

function workspaceLayout({ path, title, active, heading, body, extraScripts = [], extraCss = [], siteCss = true }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="robots" content="noindex, nofollow">
<meta name="theme-color" content="#0a284e">
<link rel="icon" type="image/png" href="/assets/icons/package-navy.png">
${siteCss ? '<link rel="stylesheet" href="/site/site.css">\n' : ""}<link rel="stylesheet" href="/site/workspace.css">${extraCss.map((href) => `\n<link rel="stylesheet" href="${href}">`).join("")}
</head>
<body class="ws" data-workspace="${active}">
${workspaceShell({ active, heading, body, flush: !siteCss })}
<script type="module" src="/site/workspace.js"></script>
${extraScripts.map((src) => `<script type="module" src="${src}"></script>`).join("\n")}
</body>
</html>
`;
}

function layout({ path, title, description, body, extraScripts = [], extraCss = [], mainClass = "" }) {
  const nav = [["/#services", "Products"], ["/#how", "How it works"], ["/early-access/", "Early access"], ["/help/", "Help"]]
    .map(([href, label]) => `<a href="${href}">${label}</a>`).join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<meta name="theme-color" content="#0a284e">
<link rel="canonical" href="https://epost.pk${path}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:type" content="website"><meta property="og:url" content="https://epost.pk${path}">
<link rel="icon" type="image/png" href="/assets/icons/package-navy.png">
<link rel="stylesheet" href="/site/site.css">${extraCss.map((href) => `\n<link rel="stylesheet" href="${href}">`).join("")}
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<div class="topnote">Free early access · Demonstration data is always labelled · Independent software, not affiliated with Pakistan Post</div>
<header class="site-header">
  <a class="brand" href="/" aria-label="ePost.pk home">${logo()}</a>
  <nav id="site-nav" aria-label="Main navigation">${nav}</nav>
  <div class="header-actions"><a class="sign" href="/login/">Sign in</a><a class="button header-cta" href="/register/">Start free</a><button class="menu-toggle" type="button" aria-expanded="false" aria-controls="site-nav">Menu</button></div>
</header>
<main id="main"${mainClass ? ` class="${mainClass}"` : ""}>
${body}
</main>
<footer>
  <div>${logo("", 170, 57)}<p>Independent software for businesses that use Pakistan Post. ePost.pk is not affiliated with, endorsed by or connected to Pakistan Post. Postal booking, delivery, complaints and money order issuance remain with the postal operator.</p><small>Figures in the homepage preview are demonstration data. Your own dashboard shows only your records.</small></div>
  <div class="foot-links" data-service-order><b>Products</b><a data-service="labels" href="/labels/">Labels</a><a data-service="money-orders" href="/money-orders/">Money Orders</a><a data-service="tracking" href="/tracking/">Tracking</a><a data-service="complaints" href="/complaints/">Complaints</a></div>
  <div class="foot-links"><b>ePost.pk</b><a href="/register/">Create free account</a><a href="/login/">Sign in</a><a href="/early-access/">Free early access</a><a href="/help/">Help and contact</a><a href="/privacy/">Privacy policy</a><a href="/terms/">Terms of use</a></div>
</footer>
<script type="module" src="/site/site.js"></script>
${extraScripts.map((src) => `<script type="module" src="${src}"></script>`).join("\n")}
</body>
</html>
`;
}

const badge = (kind, text) => `<span class="badge ${kind}">${text}</span>`;
const service = (id, cls, href, ic, name, line, status) => `<a class="service ${cls}" id="${id}" data-service="${id}" href="${href}"><div><div class="service-title">${icon(ic)}<h2>${name}</h2></div>${status}</div><div class="service-bottom"><p>${line}</p><img class="round-arrow" src="/assets/icons/arrow-right-navy.png" alt="" width="34" height="34"></div></a>`;
const status = (cls, label, kind) => `<span class="status ${cls}">${kind ? `<img src="/assets/icons/${kind}.png" alt="" width="14" height="14">` : ""}${label}</span>`;

const home = `
<section class="hero" aria-labelledby="hero-title">
  <div class="hero-copy">
    <h1 id="hero-title">Labels,<br> Money Orders,<br> Tracking <span>&amp;</span><br> Complaints</h1>
    <p class="hero-label">Built for businesses using Pakistan Post.</p>
    <p class="hero-description">Print your labels, prepare money orders, track shipments and manage complaints in one workspace. Follow up on delays and reconcile payments.</p>
    <div class="hero-actions hero-account">
      <a class="button hero-primary" href="/register/" data-journey="register">Create free account<img src="/assets/icons/arrow-right-white.png" alt="" width="20" height="20"></a>
      <a class="button hero-secondary hero-signin" href="/login/" data-journey="signin">Sign in</a>
    </div>
    <p class="independence">Independent software, not affiliated with Pakistan Post.</p>
  </div>
  <div class="hero-scene">
    <div class="scene" role="img" aria-label="Illustration: a label printer prints a sample shipping label, the label goes onto a parcel, and the parcel is dispatched.">
      <div class="printer"><span class="printer-name">ePost<b>.pk</b></span><i class="printer-light"></i><i class="printer-slot"></i></div>
      <div class="feed"><div class="slip"><b>VPL00000001</b><i class="bars"></i><span>Sample Customer<br>Lahore</span><em>SAMPLE</em></div></div>
      <div class="track"><div class="parcel"><div class="parcel-label">VPL00000001<i class="bars"></i></div></div></div>
      <svg class="van" viewBox="0 0 128 84" aria-hidden="true" focusable="false"><rect x="0" y="4" width="82" height="64" rx="8" fill="#c22237"/><path d="M82 22h22l20 24v22H82z" fill="#e9eef8"/><path d="M88 28h14l13 17H88z" fill="#1f5aa6"/><path d="M12 24h58v30H12z" fill="#fff"/><path d="M12 24l29 18 29-18" fill="none" stroke="#1f5aa6" stroke-width="4"/><circle cx="24" cy="70" r="12" fill="#14213d"/><circle cx="24" cy="70" r="4" fill="#e9eef8"/><circle cx="102" cy="70" r="12" fill="#14213d"/><circle cx="102" cy="70" r="4" fill="#e9eef8"/></svg>
      <div class="belt"></div>
    </div>
    <ol class="scene-steps" aria-label="The work, step by step"><li>Upload file</li><li>Print labels</li><li>Prepare Money Orders</li><li>Dispatch shipment</li><li>Track shipment</li></ol>
    <label class="scene-pause"><input type="checkbox"> Pause animation</label>
  </div>
</section>
<section id="services" class="services container" aria-label="Four postal business tools" data-service-order>
  ${service("labels", "entry", "/labels/", "printer-navy", "Labels", "Print shipping labels", badge("early", "Early access · single and bulk printing"))}
  ${service("money-orders", "entry", "/money-orders/", "coins-amber", "Money Orders", "Prepare Money Orders", badge(MO_ENABLED ? "early" : "soon", MO_ENABLED ? "Early access" : "Coming soon"))}
  ${service("tracking", "premium", "/tracking/", "map-pin-navy", "Tracking", "Track shipments", badge("early", "Early access · your own records"))}
  ${service("complaints", "premium", "/complaints/", "message-square-navy", "Complaints", "Lodge complaints", badge("early", "Early access · draft and handoff"))}
</section>
<section class="container" aria-labelledby="print-title" style="margin-block:10px 40px">
  <div class="card-grid">
    <article class="card"><h3 id="print-title">Works with the printers you already have</h3><p>Prepare A4 sheets for a normal laser printer, with Code 128 barcodes on every label. Your files are processed in your browser, not uploaded.</p></article>
    <article class="card"><h3>Your details, your labels</h3><p>Recipient details come only from your own spreadsheet, sender details only from your saved sender profile. Nothing is filled in for you.</p></article>
    <article class="card"><h3>Honest about what is live</h3><p>Early-access tools are marked. Anything that needs a postal-system connection is shown as coming soon, never simulated.</p></article>
  </div>
</section>
<section class="dashboard-section container" id="dashboard" aria-labelledby="dashboard-title">
  <div class="section-heading"><h2 id="dashboard-title">Your shipment and payment dashboard</h2><p>Manage follow-ups, aging shipments and reconcile money received.</p></div>
  <div class="dashboard-frame">
    <aside class="dash-sidebar" aria-label="Illustrative workspace navigation">
      <div class="dash-brand">${logo("", 155, 52)}</div>
      <div class="dash-nav" data-sidebar-order tabindex="0" role="region" aria-label="Demonstration workspace menu; scroll horizontally on small screens">${WORKSPACE_NAV.map(([id, , label, ic], i) => `<div data-ws="${id}"${i === 0 ? ' class="nav-active"' : ""}><img src="/assets/icons/${ic}-${i === 0 ? "navy" : "white"}.png" alt="" width="22" height="22">${label}</div>`).join("")}</div>
    </aside>
    <div class="dashboard-main">
      <p class="sample-note"><b>Demonstration data</b> · not real shipments, payments or customers</p>
      <div class="metrics">
        <article class="metric tint-green"><img src="/assets/icons/package-navy.png" alt="" width="37" height="37"><div><span>Shipments</span><strong>248</strong></div></article>
        <article class="metric tint-green"><img src="/assets/icons/coins-navy.png" alt="" width="37" height="37"><div><span>Payments received</span><strong>Rs. 82,450</strong></div></article>
        <article class="metric tint-gold"><img src="/assets/icons/file-text-navy.png" alt="" width="37" height="37"><div><span>Money orders pending</span><strong>Rs. 31,200</strong></div></article>
        <article class="metric tint-red"><img src="/assets/icons/triangle-alert-red.png" alt="" width="37" height="37"><div><span>Needs follow-up</span><strong>12</strong></div></article>
      </div>
      <div class="dashboard-lower">
        <div class="table-panel" tabindex="0" role="region" aria-label="Demonstration shipments table; scroll horizontally on small screens">
          <table><thead><tr><th scope="col">Article reference</th><th scope="col">Age</th><th scope="col">Shipment status</th><th scope="col">Payment status</th><th scope="col" class="amount">Amount (PKR)</th></tr></thead><tbody>
          <tr><td>VPL-DEMO-01</td><td>3 days</td><td>${status("received", "Delivered", "check-navy")}</td><td>${status("received", "Received", "check-navy")}</td><td class="amount">Rs. 550</td></tr>
          <tr><td>VPP-DEMO-02</td><td>9 days</td><td>${status("transit", "In transit", "truck-blue")}</td><td>${status("pending", "Pending")}</td><td class="amount">Rs. 1,250</td></tr>
          <tr><td>VPL-DEMO-03</td><td>15 days</td><td>${status("returned", "Returned", "undo-red")}</td><td>${status("returned", "Returned")}</td><td class="amount">Rs. 850</td></tr>
          <tr><td>RL-DEMO-04</td><td>5 days</td><td>${status("received", "Delivered", "check-navy")}</td><td>${status("pending", "Pending")}</td><td class="amount">Rs. 2,400</td></tr>
          </tbody></table>
          <p class="table-caption">Four demonstration rows; the summary values above are not totals of these rows.</p>
        </div>
        <div class="side-panels">
          <article class="mini-panel"><h3><img src="/assets/icons/package-navy.png" alt="" width="23" height="23">Shipment aging</h3><strong>Review shipments aged 15 days</strong><div class="warning"><img src="/assets/icons/triangle-alert-amber.png" alt="" width="17" height="17">Example reminder, set by you</div></article>
          <article class="mini-panel"><h3><img src="/assets/icons/message-square-navy.png" alt="" width="23" height="23">Complaint management</h3><strong>1 draft for review</strong><p>Review it, then submit through the official channel.</p></article>
          <article class="mini-panel"><h3><img src="/assets/icons/coins-navy.png" alt="" width="23" height="23">Money order reconciliation</h3><dl><dt>Received</dt><dd>Rs. 82,450</dd><dt>Outstanding</dt><dd>Rs. 31,200</dd><dt>Returned</dt><dd>Rs. 850</dd></dl></article>
        </div>
      </div>
    </div>
  </div>
  <p class="capability-note">This dashboard is a demonstration. Statuses and payments will come only from records you enter or authorised sources. No live postal integration is shown or implied.</p>
</section>
<section id="how" class="container how"><h2>Prepare, print, book and follow up</h2><div class="flow"><div><img src="/assets/icons/file-text-navy.png" alt="" width="31" height="31"><b>Import shipments</b><span>Enter or import your own records.</span></div><div><img src="/assets/icons/printer-navy.png" alt="" width="31" height="31"><b>Prepare &amp; print</b><span>Prepare shipping labels on your own printer.</span></div><div><img src="/assets/icons/package-navy.png" alt="" width="31" height="31"><b>Book at the post office</b><span>Booking stays with the postal operator.</span></div><div><img src="/assets/icons/map-pin-navy.png" alt="" width="31" height="31"><b>Follow up</b><span>Review shipment and payment records.</span></div></div></section>
<section id="early-access" class="container early"><div><h2>Start managing your postal business.</h2><p>Free early access. No payment details are asked for and no subscription is active. <a href="/register/" style="text-decoration:underline;font-weight:700">Create your free account</a> to save sender profiles and shipment records, or just leave your email to hear about new tools.</p><form class="early-form" data-api="/api/early-access" aria-label="Join early access"><label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label><input type="email" name="email" required maxlength="160" autocomplete="email" placeholder="Your email address" aria-label="Email address"><input type="hidden" name="source" value="home"><label class="check"><input type="checkbox" name="consent" required><span>I agree to be contacted about early access (see the <a href="/privacy/">privacy policy</a>).</span></label><button class="button hero-primary" type="submit">Join free early access</button><p class="form-status" role="status" aria-live="polite"></p></form></div><div class="early-note">Free early access. One free account opens one workspace with Labels, Money Orders, Tracking and Complaints.</div></section>
`;

const pages = [];
/** Forms are sent by script. If a visitor submits before the script has loaded, a form without a method would put its fields (even a password)
 *  into the address bar: every form is therefore method="post", and forms that hold a password or token start with a disabled button that the script enables. */
export const safeForms = (html) => html.replace(/<form(?![^>]*\bmethod=)/gu, '<form method="post"').replace(/<form[^>]*>[\s\S]*?<\/form>/gu, (form) =>
  /type="password"|name="token"|data-auth=/u.test(form) ? form.replace(/type="submit"(?! disabled)/gu, 'type="submit" disabled') : form);
const add = (path, page) => pages.push([path, layout({ path, ...page })]);

add("/", { title: "ePost.pk | Labels, Money Orders, Tracking & Complaints", description: "Independent software for businesses using Pakistan Post: print shipping labels, prepare money orders, follow up shipments and prepare complaints. Free early access.", body: home, extraCss: ["/site/scene.css"] });

const product = (name, lead, availability, sections, cta) => `<div class="page"><p>${availability}</p><h1>${name}</h1><p class="lede">${lead}</p>${sections}<div class="cta-row">${cta}</div></div>`;

const trackingBody = `<div class="page wide"><p>${badge("early", "Early access · your own records")}</p><h1>Tracking</h1><p class="lede">Record your shipments one by one or import a spreadsheet, see which are getting old, follow up payments and prepare complaints.</p>
<div class="notice info"><b>How statuses work.</b> ePost.pk does not read the postal tracking system. Every status shown here was recorded by you, or came from a tracking file you supplied, and always shows its source and time. Use the official link on each row to check an article, then record what you found. Aging levels are your own internal reminders, not official delivery times.</div>
<div id="trackNotes" aria-live="polite"></div>
<div class="dash-grid" id="trackSummary" aria-live="polite"></div>
<h2>Aging</h2><div class="cta-row" id="bandChips" role="group" aria-label="Filter by aging level"></div>
<details class="card" open><summary><b>Add one shipment</b></summary>
<form id="trackForm" class="form" style="max-width:none;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));align-items:end"><label>Article / barcode number<input name="article" required maxlength="20" placeholder="VPL12345678" autocomplete="off" spellcheck="false"></label><label>Dispatch date<input type="date" name="booked" required></label><label>Recipient (optional)<input name="recipient" maxlength="80" autocomplete="off"></label><label>Destination (optional)<input name="destination" maxlength="80" autocomplete="off"></label><label>Service category<select name="service"><option value="">Not set / detect from number</option><option value="RGL">Registered (RGL)</option><option value="UMS">Urgent Mail (UMS)</option><option value="VPL">Value Payable Letter (VPL)</option><option value="VPP">Value Payable Parcel (VPP)</option><option value="COD">Cash on Delivery (COD)</option><option value="PARCEL">Parcel</option><option value="EMS">Express / courier</option><option value="OTHER">Other</option></select></label><label>Amount receivable (PKR, optional)<input type="number" name="amount" min="0" step="any" inputmode="decimal"></label><label>Status you recorded<select name="status"><option value="unverified">Pending verification</option><option value="transit">In transit</option><option value="delivered">Delivered</option><option value="returned">Returned</option></select></label><label>If an amount is entered<select name="payment"><option value="pending">Payment pending</option><option value="received">Payment received</option></select></label><label>Notes (optional)<input name="notes" maxlength="300" autocomplete="off"></label><button class="button btn-green" type="submit">Add shipment</button><p class="form-status" id="trackMsg" role="status"></p></form></details>
<details class="card" id="importBox"><summary><b>Import a spreadsheet (CSV or Excel .xlsx)</b></summary>
<p>First row = column names. Dates are read day first (05/01/2026 is 5 January). Keep the article column formatted as <b>Text</b> in Excel so leading zeros survive; ePost.pk never changes an article number you give it and never invents one.</p>
<label>Choose file <input type="file" id="importFile" accept=".csv,.xlsx,text/csv"></label>
<div id="importMap" hidden><h3>Match your columns</h3><div id="mapGrid"></div>
<div class="form" style="max-width:none;grid-template-columns:repeat(auto-fit,minmax(260px,1fr))"><label>Article already recorded with the same date<select id="onDuplicate"><option value="skip">Skip it</option><option value="update">Update its details (never its status)</option></select></label><label>Article already recorded with a different date<select id="onReforward"><option value="skip">Skip it</option><option value="add">Add it as a separate re-forwarded dispatch</option></select></label></div>
<div id="importPreview" class="notice" role="status"></div><div class="cta-row"><button class="button btn-green" type="button" id="importGo" disabled>Import</button><button class="button btn-line" type="button" id="importCancel">Cancel</button></div></div></details>
<details class="card" id="statusBox"><summary><b>Update statuses from a tracking file you already have</b></summary>
<p>Use a file you exported or typed from official sources you are allowed to use: columns for the article number and the status (Delivered, Returned, In transit), optionally the date. Only your existing shipments are updated; unknown statuses are rejected, never guessed.</p>
<label>Choose file <input type="file" id="statusFile" accept=".csv,.xlsx,text/csv"></label><div id="statusPreview" class="notice" role="status" hidden></div><div class="cta-row"><button class="button btn-green" type="button" id="statusGo" hidden>Apply these updates</button></div></details>
<h2>Your shipments</h2>
<form id="filters" class="form" style="max-width:none;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));align-items:end"><label>Search<input type="search" name="q" placeholder="Article, name, city, note" maxlength="60"></label><label>Status<select name="status"><option value="">All</option><option value="unverified">Pending verification</option><option value="transit">In transit</option><option value="delivered">Delivered</option><option value="returned">Returned</option><option value="cancelled">Cancelled</option></select></label><label>Aging level<select name="band"><option value="">All</option><option value="alert">Needs attention (Attention or worse)</option><option value="0">Normal</option><option value="1">Attention</option><option value="2">Delayed</option><option value="3">Urgent</option><option value="4">Critical</option></select></label><label>Service<select name="service"><option value="">All</option><option value="RGL">RGL</option><option value="UMS">UMS</option><option value="VPL">VPL</option><option value="VPP">VPP</option><option value="COD">Cash on Delivery (COD)</option><option value="PARCEL">Parcel</option><option value="EMS">Express</option><option value="OTHER">Other</option></select></label><label>Payment<select name="payment"><option value="">All</option><option value="pending">Pending</option><option value="received">Received</option><option value="none">No amount</option></select></label><label>Dispatched from<input type="date" name="from"></label><label>to<input type="date" name="to"></label><label class="check"><input type="checkbox" name="reforwarded" value="1"><span>Re-forwarded only</span></label></form>
<div class="table-wrap" tabindex="0" role="region" aria-label="Your shipment records"><table><thead><tr><th scope="col"><input type="checkbox" id="selPage" aria-label="Select all on this page"></th><th scope="col">Article</th><th scope="col">Dispatched</th><th scope="col">Age / level</th><th scope="col">Last recorded status</th><th scope="col">Recipient / destination</th><th scope="col">Amount</th><th scope="col">Actions</th></tr></thead><tbody id="trackRows"></tbody></table></div>
<p id="trackEmpty" class="notice">No shipments recorded yet.</p>
<div class="cta-row"><button class="small-btn" id="prevPage" type="button">Previous</button><span id="pageInfo" role="status"></span><button class="small-btn" id="nextPage" type="button">Next</button></div>
<div class="cta-row"><button class="button btn-gold" id="makeComplaint" type="button" disabled>Prepare complaint for selected</button><button class="button btn-line" id="trackExport" type="button">Export as CSV</button><button class="button btn-line" id="trackClear" type="button">Clear this browser</button><a class="button btn-line" href="${OFFICIAL_TRACK}" rel="noopener noreferrer" target="_blank">Open official Pakistan Post tracking</a></div>
<p id="actionMsg" class="form-status" role="status"></p>
<details class="card" id="settingsBox" hidden><summary><b>Aging levels</b></summary><form id="bandsForm" class="form" style="max-width:none;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));align-items:end"><label>Normal up to (days)<input type="number" name="b0" min="1" max="365" required></label><label>Attention up to<input type="number" name="b1" min="1" max="365" required></label><label>Delayed up to<input type="number" name="b2" min="1" max="365" required></label><label>Urgent up to<input type="number" name="b3" min="1" max="365" required></label><button class="button btn-green" type="submit">Save levels</button></form><p class="hint">Anything older than the last number is Critical. Defaults: 7, 14, 21, 30. Delivered and returned shipments never raise alerts.</p></details>
<p class="hint" id="modeNote"></p></div>`;
add("/tracking/", { title: "Tracking | ePost.pk", description: "Manage your shipment records in bulk, see aging parcels and payments, and open the official Pakistan Post tracking page for each article.", extraScripts: ["/site/tracker.js"], body: trackingBody });

const complaintsBody = `<div class="page wide"><p>${badge("early", "Early access · draft and handoff")}</p><h1>Complaints</h1><p class="lede">Prepare clear complaint drafts, review and approve them, then submit them yourself through the official channel and record the reference you are given.</p>
<div class="notice info"><b>ePost.pk does not submit complaints.</b> It prepares the text. A complaint exists only once the postal operator gives you a reference, so type that reference in here after you submit. ePost.pk never creates or guesses a reference and never marks a complaint as submitted without one.</div>
<div id="cmpManaged" hidden><h2>Your complaints</h2><div id="cmpDue" aria-live="polite"></div><div id="cmpList"></div>
<p>To start a new complaint, select shipments on the <a href="/workspace/tracking/" style="text-decoration:underline">Tracking module</a> (filter by Delayed or worse) and choose <b>Prepare complaint for selected</b>.</p><div class="cta-row"><button class="button btn-line" id="cmpExport" type="button">Export complaints as CSV</button><a class="button btn-gold" href="${OFFICIAL_COMPLAINTS}" rel="noopener noreferrer" target="_blank">Open official complaint page</a></div><p id="cmpMsg" class="form-status" role="status"></p></div>
<h2 id="quickTitle">Quick draft for one article</h2><p class="hint" id="quickNote">Works without an account. Nothing is stored or sent.</p>
<form id="complaintForm" class="form"><label>Complaint type<select name="kind"><option value="delay">Delay in delivery</option><option value="nodelivery">Marked delivered but not received</option><option value="payment">Payment or money order not received</option><option value="damaged">Damaged or opened parcel</option><option value="conduct">Staff conduct</option><option value="other">Other</option></select></label><label>Article number<input name="article" required maxlength="40" autocomplete="off"></label><label>Booking date<input type="date" name="booked"></label><label>Booking post office (optional)<input name="office" maxlength="80"></label><label>Earlier complaint reference (optional)<input name="previous" maxlength="60"></label><label>What happened<textarea name="details" rows="5" required maxlength="1500"></textarea></label><button class="button btn-green" type="submit">Prepare draft</button></form>
<div id="draftResult" hidden><h2>Your draft</h2><label for="draftText" class="sr-only">Complaint draft text</label><textarea id="draftText" rows="10" style="width:100%;font:inherit;padding:12px;border:1.5px solid #9aa89f;border-radius:9px"></textarea><div class="cta-row"><button class="button btn-line" id="copyDraft" type="button">Copy draft</button><a class="button btn-gold" href="${OFFICIAL_COMPLAINTS}" rel="noopener noreferrer" target="_blank">Open official complaint page</a></div><p id="copyStatus" role="status"></p></div>
<p>The quick draft is created in your browser and is not stored or sent anywhere by ePost.pk.</p></div>`;
add("/complaints/", { title: "Complaints | ePost.pk", description: "Prepare complaint drafts for delayed shipments, review and approve them, hand them to the official Pakistan Post channel and keep the reference you receive.", extraScripts: ["/site/complaints.js"], body: complaintsBody });

add("/labels/", { title: "Labels | ePost.pk", description: "Print Code 128 shipping labels on a normal A4 laser printer from your own spreadsheet. Free early access, works in your browser.", body: product("Labels", "Turn a spreadsheet into print-ready shipping labels, 18 to an A4 sheet, with a barcode on every label.", badge("early", "Early access · available now"), `<ol class="steps"><li>Upload your Excel or CSV file.</li><li>Check the preview.</li><li>Print, or save as PDF.</li></ol><p class="hint">Your file is read in your browser and is not uploaded. Print one sheet on plain paper first: <a href="/help/#printer-check" style="text-decoration:underline">check your printer</a>.</p>`, `<a class="button btn-gold" href="/register/" data-journey="register" data-service="labels">Create free account</a><a class="button btn-line" href="/login/?next=/workspace/labels/" data-journey="signin">Sign in</a>`) });

add("/money-orders/", { title: "Money Orders | ePost.pk", description: "Prepare money order details from your uploaded file and print the completed forms.", body: product("Money Orders", "Prepare money order details and reconcile payments against your shipments.", badge(MO_ENABLED ? "early" : "soon", MO_ENABLED ? "Early access" : "Coming soon"), `<div class="notice"><b>Early access.</b> ePost.pk prints money order forms with your details on plain A4 paper. Print one first and confirm your post office accepts it before printing a batch. Physical printing is not yet verified, and no postal approval is claimed.</div><p>ePost.pk does not issue money orders or move money. Money orders are issued by Pakistan Post. The workspace prepares VPL, VPP and COD forms from your batch and independent money transfers, for printing or PDF download, and helps you compare payments received with your shipment records.</p>`, `<a class="button btn-gold" href="/register/" data-journey="register">Create free account</a><a class="button btn-line" href="/early-access/">Join free early access</a>`) });

add("/early-access/", { title: "Free early access | ePost.pk", description: "Join free early access to ePost.pk. No payment details, no subscription.", body: `<div class="page"><h1>Free early access</h1><p class="lede">ePost.pk is in early access and free to use. There are no subscriptions and we do not ask for payment details.</p>
<div class="notice ok"><b>What you get now:</b> create a free account to open your workspace: Labels, Money Orders, Tracking and Complaints. Sender profiles, column mappings and shipment records stay in your account. Joining this list only tells us which tools you want when they open.</div>
<form class="form" data-api="/api/early-access" aria-label="Join early access"><label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label><label>Email address<input type="email" name="email" required maxlength="160" autocomplete="email"></label><label>Business name (optional)<input name="business" maxlength="100" autocomplete="organization"></label><label>What do you mainly need?<select name="interest"><option value="">Choose one (optional)</option><option>Labels</option><option>Money Orders</option><option>Tracking</option><option>Complaints</option><option>All of them</option></select></label><input type="hidden" name="source" value="early-access"><label class="check"><input type="checkbox" name="consent" required><span>I agree to be contacted about early access. I have read the <a href="/privacy/" style="text-decoration:underline">privacy policy</a>.</span></label><button class="button btn-green" type="submit">Join the list</button><p class="form-status" role="status" aria-live="polite"></p></form>
<p>This registers your interest only: no account is created and nothing is charged. To use the free tools with saved profiles, <a href="/register/" style="text-decoration:underline">create a free account</a>. Prices, if any, will be announced separately and are never applied without your agreement.</p></div>` });

add("/help/", { extraScripts: ["/site/calibration.js"], title: "Help and contact | ePost.pk", description: "How ePost.pk works, answers to common questions and how to contact us.", body: `<div class="page"><h1>Help and contact</h1>
<h2>Common questions</h2>
<h3>Is ePost.pk part of Pakistan Post?</h3><p>No. ePost.pk is independent software. It is not affiliated with, endorsed by or connected to Pakistan Post. Booking, delivery, complaints and money orders remain with the postal operator.</p>
<h3>Does it track my parcels automatically?</h3><p>Not yet. Today you keep your own shipment records and open the official tracking page. Anything automatic will be announced when it exists and is allowed.</p>
<h3>Where do the sender details on my labels come from?</h3><p>Only from your saved sender profile, shown to you before you print. Sender columns in a spreadsheet are ignored. Add or change it in Labels or under Settings; the sender's telephone is printed too.</p>
<h3>Are my files uploaded?</h3><p>The file itself is never uploaded: it is read in your browser and one import then serves Labels, Money Orders, Tracking and Complaints. The imported records, and a copy of the file for correcting its columns, stay in that browser until you sign out, unless you tick "Save this batch in my account". Articles you confirm as dispatched are stored in your account as shipments. See the <a href="/privacy/" style="text-decoration:underline">privacy policy</a>.</p>
<h3>Does importing a file or printing a label record a dispatch?</h3><p>No. An article becomes a shipment only when you confirm in Tracking that you handed it over. Complaints can be prepared only for confirmed dispatches that are still undelivered.</p>
<h3 id="printer-check">How do I check my printer before using label stock?</h3><p>Alignment depends on your printer and driver, and ePost.pk has not verified output on every printer. Download the calibration sheet; it is made in your browser and records nothing.</p><p><button class="button btn-line" type="button" data-calibration="A4">Calibration sheet: A4 · 65 × 44 mm</button></p><details><summary>Steps</summary><ol class="steps"><li>Print the calibration sheet on plain paper. Choose <b>Actual size / 100%</b> (not "Fit to page") and turn off any "scale to printable area" option.</li><li>Measure the 100 mm × 100 mm scale-check square on page 2 with a ruler. Each side should measure 100 mm within about 1 mm. If not, fix the printer scaling and print again.</li><li>Hold page 1 against a sheet of your label stock up to the light. The boxes should sit inside the labels with an even margin on all four sides.</li><li>If the print is shifted, note the offset in millimetres and adjust the margin or driver setting. Repeat until the boxes sit inside the labels.</li><li>Print one real label and scan its barcode with a phone or scanner before printing a full batch.</li></ol></details>
<h3>What does it cost?</h3><p>Early access is free. No subscription is active and no payment details are collected.</p>
<h2>Contact us</h2><p>Send a message and we will reply to the address you give.</p>
<form class="form" data-api="/api/contact" aria-label="Contact form"><label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label><label>Your name<input name="name" required maxlength="80" autocomplete="name"></label><label>Email address<input type="email" name="email" required maxlength="160" autocomplete="email"></label><label>Message<textarea name="message" rows="5" required maxlength="1500"></textarea></label><label class="check"><input type="checkbox" name="consent" required><span>I agree that ePost.pk may use these details to reply to me (see the <a href="/privacy/" style="text-decoration:underline">privacy policy</a>).</span></label><button class="button btn-green" type="submit">Send message</button><p class="form-status" role="status" aria-live="polite"></p></form></div>` });

add("/privacy/", { title: "Privacy policy | ePost.pk", description: "What ePost.pk collects, what stays in your browser, what an account stores and how to delete it.", body: `<div class="page"><h1>Privacy policy</h1><p class="lede">Short version: your spreadsheet files are read in your browser and never uploaded. If you create an account we store the profile details, sender profiles, column mappings, shipments you confirm and any imported batch you choose to save, and you can download or delete all of it.</p>
<h2>What stays in your browser</h2><p>The file you import on the dashboard is read locally and is not uploaded. The records taken from it (a "batch") are kept in this browser's storage, with a copy of the file so that its columns can be corrected; they are deleted when you sign out or when another account signs in on the same browser, and you can delete a batch at any time. On a shared computer, always sign out. Without an account, sender profiles, saved mappings and the shipment notebook stay in your browser's local storage on your device. A national ID number (CNIC) is never saved in a sender profile or account profile. A CNIC you type while preparing a money order is used only in your browser for that form; it is not saved or sent.</p>
<h2>What an account stores</h2><p>When you register: your email address, your name or business name, the account type, a salted scrypt hash of your password (never the password itself), the time you accepted these terms, and the time of your last sign-in. When you use the free tools while signed in: your business profile, sender profiles, saved column mappings, label print settings, the shipments you add or confirm as dispatched (article number, dispatch date, receiver name, destination, optional amount, notes, status, and the payments you record with their history: amount, date, reference and note), complaint drafts and references you record, and counts of label batches and PDFs you prepared (counts only, never the label contents).</p><p><b>Plans and usage:</b> your plan and its dates, upgrade requests, and for the monthly allowances a one-way fingerprint of each label, Money Order, dispatch and complaint counted (not its contents). <b>Duplicate files:</b> the name and a one-way fingerprint of each file you import, so that the same file is not imported twice; the file itself is not sent. <b>Businesses:</b> the registered name, address and contact numbers, and your requests to change them.</p><p><b>Saved batches, only if you ask:</b> when you tick "Save this batch in my account" we store that batch's order details, receiver names, phone numbers, addresses, article numbers, amounts, products and sender details, so that you can open it on another device. E-mail addresses and any other column of your file are not sent. It stays until you delete the batch or the account.</p><p>Each account's data is held in its own separate storage object, reachable only from that account's session.</p>
<h2>Cookies</h2><p>Signing in sets one strictly necessary, secure, HTTP-only session cookie that keeps you signed in for up to 14 days; signing out deletes it. Visitors who are not signed in receive no cookies. There are no advertising or analytics cookies.</p>
<h2>Emails</h2><p>We send only the emails that an account needs: address confirmation, a single welcome message after you confirm, password reset and a notice if someone tries to register an address that already has an account. We send no marketing from the account system. They are sent from a dedicated address on mail.epost.pk through Resend, a transactional email provider that processes the recipient address and message text for delivery. Delivery status for each message (delivered, bounced) is kept by that provider for a limited period.</p>
<h2>Other sign-ups and messages</h2><p><b>Early-access list:</b> your email address, optionally a business name and your main interest, the time you agreed and the page you signed up from. Joining the list does not create an account; if you later register with the same address, we mark the list entry as linked so there is one record. <b>Contact form:</b> your name, email address and message, used only to reply to you.</p>
<h2>Who can see account data</h2><p>The site operator's administrator can see account details (email, name, account type, status, sign-up and last sign-in time) to support and secure the service. Administrator pages do not show your batches, shipment records, complaints, sender profiles or mappings. We do not sell or share your data for advertising.</p>
<h2>Hosting and logs</h2><p>The site is delivered by Cloudflare, which processes requests (such as IP address and browser type) for security and delivery, and which stores account data for us, under its own terms. For abuse protection we keep short-lived counters keyed by a hash of your network address.</p>
<h2>Your choices</h2><p>In Account settings you can edit your profile, change your password, download all stored data as a file and delete your account; deletion removes the account, its sessions, its stored data and any linked early-access entry. You can also ask through the contact form on the <a href="/help/" style="text-decoration:underline">Help page</a>.</p>
<h2>Retention</h2><p>Account data is kept until you delete the account. Unconfirmed accounts and one-time links expire automatically. Contact messages are kept until answered and then removed on request.</p>
<h2>Children</h2><p>The service is for businesses and is not directed at children.</p>
<h2>Changes</h2><p>We will update this page if what we collect changes, before the change takes effect.</p></div>` });

add("/terms/", { title: "Terms of use | ePost.pk", description: "Terms for using ePost.pk during free early access.", body: `<div class="page"><h1>Terms of use</h1><p class="lede">By using ePost.pk you agree to these terms. They apply during free early access.</p>
<h2>Independent service</h2><p>ePost.pk is independent software. It is not affiliated with, endorsed by or connected to Pakistan Post or any government body. We do not issue postal articles, tracking numbers, complaints references or money orders, and we do not access postal systems on your behalf.</p>
<h2>Early access</h2><p>The service is provided free, "as is", and may change, be limited or be withdrawn. Features marked "Coming soon" are not available. Accounts start on the Free plan; <a href="/plans/" style="text-decoration:underline">plans</a> have monthly allowances, and paid plans are arranged with us directly. No payment is collected on this site and nothing is charged unless you separately agree to it.</p>
<h2>Accounts</h2><p>An account is free during early access. Give a real email address that you control, keep your password private and tell us if you suspect misuse. You may delete your account at any time in Account settings. We may suspend an account that breaks these terms or endangers the service. The Printing tools prepare documents on your device: they do not reserve, issue or validate postal numbers.</p>
<h2>Your data and your responsibility</h2><p>You are responsible for the accuracy of the records you enter or import, for having the right to use the personal data of your customers, and for checking every label, draft and figure before you rely on it. Print one test sheet before using pre-cut stock: output depends on your printer and driver.</p>
<h2>Acceptable use</h2><p>Do not use the site to break the law, to send harmful content or automated requests, or to interfere with the service or other users.</p>
<h2>No guarantees</h2><p>To the extent permitted by law, we do not guarantee that the service is uninterrupted or error-free, and we are not liable for losses from missed, delayed or misdirected parcels, rejected labels or payment disputes.</p>
<h2>Contact</h2><p>Questions about these terms: use the contact form on the <a href="/help/" style="text-decoration:underline">Help page</a>.</p></div>` });

// ---- Customer accounts (EPOST-004/005) ----
const BUSINESS_NOTICE = "Your registered business name cannot be changed after registration. Changes to your address and contact details require administrator approval.";
const authPage = (path, title, description, h1, lede, formHtml, extra = "", after = "") => add(path, { title, description, extraScripts: ["/site/auth.js"], body: `<div class="page"${after ? ' id="regForm"' : ""}><h1>${h1}</h1><p class="lede">${lede}</p>${extra}${formHtml}</div>${after}` });
const hp = `<label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>`;
const formStatus = `<p class="form-status" role="status" aria-live="polite"></p>`;
const pwField = (name, label, auto = "new-password") => `<label>${label}<input type="password" name="${name}" required minlength="10" maxlength="128" autocomplete="${auto}"></label>`;

authPage("/register/", "Create a free account | ePost.pk", "Create a free ePost.pk account to save sender profiles and column mappings and keep your shipment records.", "Create your free account",
  "Free during early access. No payment details are asked for and nothing is charged.",
  `<form class="form" data-auth="register" aria-label="Create account">${hp}
<label>Account type<select name="type"><option value="individual">Individual</option><option value="business">Business</option></select></label>
<label id="nameLabel">Full name<input name="name" required maxlength="80" autocomplete="name"></label>
<div id="bizFields" hidden><p class="notice"><b>${BUSINESS_NOTICE}</b></p><label>Registered business address<input name="address" required disabled maxlength="200" autocomplete="street-address"></label><label>City<input name="city" required disabled maxlength="60" autocomplete="address-level2"></label><label>Province (optional)<input name="province" disabled maxlength="60"></label><label>Postal code (optional)<input name="postalCode" disabled maxlength="10" autocomplete="postal-code"></label><label>Contact number<input name="phone" required disabled maxlength="20" autocomplete="tel"></label><label>Messaging number (optional)<input name="messaging" disabled maxlength="20"></label></div>
<label>Email address<input type="email" name="email" required maxlength="160" autocomplete="email"></label>
${pwField("password", "Password (at least 10 characters)")}<p id="pwHint" class="hint" aria-live="polite"></p>
${pwField("confirm", "Repeat the password")}<p id="pwMatch" class="hint" aria-live="polite"></p>
<label class="check"><input type="checkbox" name="terms" required><span>I have read the <a href="/terms/" style="text-decoration:underline">terms</a> and <a href="/privacy/" style="text-decoration:underline">privacy policy</a>.</span></label>
<button class="button btn-green" type="submit">Create free account</button>${formStatus}</form>
<p>Already registered? <a href="/login/" style="text-decoration:underline">Sign in</a>. We will email a link to confirm your address before you can sign in.</p>`,
  `<div id="regClosed" class="notice" hidden><b>Registration is temporarily closed.</b> New accounts cannot be created right now. <a href="/early-access/" style="text-decoration:underline">Join early access</a> and we will tell you when it opens.</div>`,
  `<div class="page" id="regDone" hidden><h2 id="regTitle" class="page-title" role="heading" aria-level="1" tabindex="-1">Check your email</h2>
<div class="notice ok" role="status"><b>Application submitted successfully. Check your email to verify your ePost account.</b></div>
<dl class="facts"><dt>Email address</dt><dd id="regEmail"></dd><dt id="regNameLabel">Full name</dt><dd id="regName"></dd></dl>
<div class="notice" id="regMail" role="alert" hidden><b>The email could not be sent just now.</b> Wait a minute, then choose Resend email.</div>
<ol class="steps"><li>Open the email from ePost.pk.</li><li>Press <b>Confirm my email address</b>.</li><li>Sign in.</li></ol>
<p>Nothing after a few minutes? Check your spam folder and the address above. If the address already has an account, the email explains how to sign in instead.</p>
<div class="cta-row"><button class="button btn-green" type="button" id="regResend">Resend email</button><button class="button btn-line" type="button" id="regChange">Change email</button></div><p class="form-status" id="regStatus" role="status" aria-live="polite"></p></div>`);

add("/plans/", { title: "Plans | ePost.pk", description: "ePost.pk plans, monthly allowances and prices.", extraScripts: ["/site/plans-page.js"], body: `<div class="page wide"><h1>Plans</h1><p class="lede">New accounts start on the Free plan. Online payment is not active: nothing is charged on this site. To move to a paid plan, sign in and choose Request upgrade.</p><div class="table-wrap" id="planTable" tabindex="0" role="region" aria-label="Plan comparison">Loading…</div><p><b>Platinum has no fixed limit per print job, and its monthly figures are fair-use limits: printing stops at them unless more is granted.</b></p><p class="hint">Months are Pakistan calendar months. A label or Money Order is counted once; printing the same one again is not counted.</p><div class="cta-row"><a class="button btn-gold" href="/register/">Create a free account</a></div></div>` });

authPage("/login/", "Sign in | ePost.pk", "Sign in to your ePost.pk account.", "Sign in", "Use the email address and password you registered with.",
  `<form class="form" data-auth="login" aria-label="Sign in"><label>Email address<input type="email" name="email" required maxlength="160" autocomplete="email"></label>${pwField("password", "Password", "current-password")}
<button class="button btn-green" type="submit">Sign in</button>${formStatus}
<div id="resendBox" hidden><button class="small-btn" type="button" id="resendBtn">Send a new confirmation email</button></div></form>
<p><a href="/forgot/" style="text-decoration:underline">Forgot your password?</a> · <a href="/register/" style="text-decoration:underline">Create a free account</a></p>
<p class="hint">Signing in opens your ePost.pk workspace: Labels, Money Orders, Tracking and Complaints.</p>`);

authPage("/forgot/", "Reset your password | ePost.pk", "Request a password-reset email for your ePost.pk account.", "Forgot your password?", "Enter your email address and we will send a reset link that works for one hour.",
  `<form class="form" data-auth="forgot" aria-label="Request password reset"><label>Email address<input type="email" name="email" required maxlength="160" autocomplete="email"></label><button class="button btn-green" type="submit">Send reset link</button>${formStatus}</form>`);

authPage("/reset/", "Choose a new password | ePost.pk", "Choose a new password for your ePost.pk account.", "Choose a new password", "After the change, every device is signed out.",
  `<form class="form" data-auth="reset" aria-label="Choose a new password"><input type="hidden" name="token">${pwField("password", "New password (at least 10 characters)")}<button class="button btn-green" type="submit">Change password</button>${formStatus}</form>`);

add("/verify/", { title: "Confirm your email | ePost.pk", description: "Confirm your email address to finish creating your ePost.pk account.", extraScripts: ["/site/verify.js"], body: `<div class="page"><h1 id="verifyTitle">Confirming your email</h1>
<p class="form-status" id="verifyStatus" role="status" aria-live="polite"></p><noscript><p class="notice">Confirming needs JavaScript. Turn it on and open the link again.</p></noscript>
<div id="verifyNext" hidden class="cta-row"><a class="button btn-gold" href="/login/?next=/workspace/&amp;verified=1">Sign in</a></div>
<div id="verifyRetry" hidden class="cta-row"><button class="button btn-green" type="button">Try again</button></div>
<form class="form" id="verifyAgain" data-auth="resend" aria-label="Request a new confirmation email" hidden><label>Email address<input type="email" name="email" required maxlength="160" autocomplete="email"></label><button class="button btn-green" type="submit">Send a new confirmation email</button>${formStatus}</form></div>` });

// ---- Unified customer workspace (EPOST-006A). Every page below is private: the Worker withholds it without a session. ----
const wsPages = [];
const ws = (path, page) => wsPages.push([path, workspaceLayout({ path, ...page })]);
const wsTitle = (name) => `${name} | ePost.pk workspace`;
const wsServices = `<nav class="ws-services" aria-label="Services" data-service-order>
<a class="ws-service" data-service="labels" href="/workspace/labels/"><img src="/assets/icons/printer-navy.png" alt="" width="28" height="28"><span>Labels<small>Single and bulk printing</small></span></a>
<a class="ws-service" data-service="money-orders" href="/workspace/money-orders/"><img src="/assets/icons/coins-amber.png" alt="" width="28" height="28"><span>Money Orders<small>${MO_ENABLED ? "Prepare and print details" : "Opens after validation"}</small></span></a>
<a class="ws-service" data-service="tracking" href="/workspace/tracking/"><img src="/assets/icons/map-pin-navy.png" alt="" width="28" height="28"><span>Tracking<small>Bulk shipment follow-up</small></span></a>
<a class="ws-service" data-service="complaints" href="/workspace/complaints/"><img src="/assets/icons/message-square-navy.png" alt="" width="28" height="28"><span>Complaints<small>Pending deliveries only</small></span></a>
</nav>`;
const mini = (id, tint, caption) => `<article class="ws-metric ${tint}"><div><span>${caption}</span><strong id="${id}">0</strong></div></article>`;
/** A part of the public Tracking page markup, reused so both pages share one definition of the shipment list. */
const trackPart = (from, to) => { const a = trackingBody.indexOf(from), b = trackingBody.indexOf(to, a + 1); if (a < 0 || b < 0) throw new Error(`Tracking markup changed: ${from}`); return trackingBody.slice(a, b); };
const metric = (id, tint, ic, caption) => `<article class="ws-metric ${tint}" id="${id}"><img src="/assets/icons/${ic}.png" alt="" width="40" height="40"><div><span>${caption}</span><strong>0</strong><small></small></div></article>`;

const importCard = `<section class="ws-panel ws-import" aria-labelledby="importTitle">
<h2 id="importTitle">Import shipments</h2>
<div class="ws-drop" id="importDrop"><div class="ws-drop-actions"><label class="ws-btn gold ws-upload" for="batchFile">Upload Excel or CSV</label><input class="ws-sr" type="file" id="batchFile" accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" disabled><a class="ws-btn" href="/samples/epost-sample.xlsx" download>Download sample file</a></div>
<span class="ws-note">or drop the file here · up to 20,000 records · read in your browser, the file itself is never uploaded</span></div>
<div class="ws-import-more"><label hidden>Existing batch <select id="batchPick"></select></label></div>
<p class="form-status" id="importStatus" role="status"></p>
<div id="matchPanel" hidden></div>
<div id="batchPanel" hidden>
<div class="ws-batch-head"><b id="batchName" dir="auto"></b><span id="batchCount"></span><span class="ws-pill delivered" id="countValid"></span><button type="button" class="ws-pill returned" id="countInvalid" title="Show the records that need correction" hidden></button><button class="small-btn" type="button" id="deleteBatch">Delete batch</button></div>
<div id="labelIssues" class="ws-ask" role="status" hidden></div>
<label class="ws-check"><input type="checkbox" id="saveBatch"><span>Save this batch in my account: names, addresses, phone numbers, articles and amounts. <small id="saveNote"></small></span></label>
</div>
${wsServices}
<div class="ws-batch-body" id="batchDetail" hidden><div id="batchRecords"></div><div class="ws-first-label"><div id="labelPreview"></div><p class="ws-note" id="previewNote"></p></div></div>
</section>`;

ws("/workspace/", { title: wsTitle("Dashboard"), active: "dashboard", heading: "Dashboard", extraScripts: ["/src/workspace/importer.ts", "/site/dashboard.js"], body: `<p class="ws-note"><b id="hello">Welcome</b> · <span id="acctType"></span></p>
${importCard}
<div class="dash-grid" id="usageGrid" aria-live="polite"></div>
<div class="ws-metrics" aria-live="polite">${metric("mShip", "ws-t-green", "package-green", "Shipments")}${metric("mRecv", "ws-t-green", "coins-navy", "Payments received")}${metric("mPend", "ws-t-gold", "file-text-navy", "Money orders pending")}${metric("mFollow", "ws-t-red", "triangle-alert-red", "Needs follow-up")}</div>
<div class="ws-lower">
  <section class="ws-panel" aria-labelledby="recentShip"><h2 id="recentShip"><img src="/assets/icons/package-navy.png" alt="" width="22" height="22">Latest shipments</h2>
    <div class="ws-table" tabindex="0" role="region" aria-label="Latest shipments"><table><thead><tr><th scope="col">Article number</th><th scope="col">Age</th><th scope="col">Shipment status</th><th scope="col">Payment status</th><th scope="col" class="num">Amount (PKR)</th></tr></thead><tbody id="dashRows"></tbody></table></div>
    <div class="ws-empty" id="dashEmpty" hidden>No shipments yet. Import a file above, then confirm its dispatch in <a href="/workspace/tracking/">Tracking</a>.</div>
    <p><a href="/workspace/shipments/" style="color:#0d4e38;font-weight:700;text-decoration:underline">All shipments</a></p></section>
  <div class="ws-side-panels">
    <article class="ws-panel" id="pAging"><h3><img src="/assets/icons/clock-navy.png" alt="" width="22" height="22">Shipment aging</h3><strong>No open shipments</strong><div class="ws-warn" hidden><img src="/assets/icons/triangle-alert-amber.png" alt="" width="16" height="16"><span></span></div><p>Your own reminder levels, not official delivery times.</p></article>
    <article class="ws-panel" id="pCmp"><h3><img src="/assets/icons/message-square-navy.png" alt="" width="22" height="22">Complaint management</h3><strong>No complaints yet</strong><p>Prepare a draft, review it, then submit it yourself through the official channel.</p></article>
    <article class="ws-panel" id="pRecon"><h3><img src="/assets/icons/coins-navy.png" alt="" width="22" height="22">Money order reconciliation</h3><dl><dt>Received</dt><dd id="rRecv">Rs. 0</dd><dt>Outstanding</dt><dd id="rOut">Rs. 0</dd><dt>Returned shipments</dt><dd id="rRet">0</dd></dl><p id="rDecide" hidden><a href="/workspace/payments/#decide" style="color:#8c2b25;font-weight:700;text-decoration:underline"></a></p><p><a href="/workspace/payments/" style="color:#0d4e38;font-weight:700;text-decoration:underline">Open payments</a></p></article>
  </div>
</div>
<div id="trackDash" aria-live="polite"></div>
<h2>Labels and profiles</h2>
<div class="dash-grid" aria-live="polite"><div class="stat" id="sLabels"></div><div class="stat" id="sProfiles"></div><div class="stat" id="sTotal"></div></div>
<h2>Recent activity</h2><ul id="recent" class="activity"></ul>` });

const batchBar = `<div id="batchBar" class="ws-batchbar"><span class="ws-note" role="status">Opening your batch…</span></div>`;
ws("/workspace/labels/", { title: wsTitle("Labels"), active: "labels", heading: "Labels", extraScripts: ["/src/workspace/labels.ts", "/site/calibration.js"], body: `${batchBar}
<div id="labelsWork" hidden>
<div class="ws-labels">
<section class="ws-panel ws-controls" aria-label="Print settings">
<div class="ws-fields ws-one"><div id="senderBox" class="ws-sender"></div>
<label>Label size<select id="paperPreset"><option value="A4">A4 · 65 × 44 mm · 18 per sheet</option></select></label>
<label hidden>Part<select id="printPart"></select></label></div>
<p class="ws-warn" id="paperNote" hidden></p>
<label class="ws-check" hidden><input type="checkbox" id="safeArea" checked><span>Keep content inside the HP LaserJet P2055dn printable area</span></label>
<p id="labelsCount" class="ws-count" role="status"></p>
<p id="labelsSummary" class="ws-note" role="status"></p>
<div id="leftOut" class="ws-ask" hidden></div>
<div id="warned" class="ws-ask" hidden></div>
<p id="productNote" class="ws-note" hidden></p>
<div class="ws-actions"><button class="ws-btn primary" type="button" id="printLabels" disabled>Print</button><button class="ws-btn" type="button" id="labelsPdf" disabled>Download PDF</button></div>
<p class="form-status" id="labelsStatus" role="status"></p>
<div id="printedAsk" class="ws-ask" hidden>Did the labels print correctly? <button class="small-btn" type="button" id="printedYes">Yes, record it</button> <button class="small-btn" type="button" id="printedNo">No</button></div>
<details><summary>More options</summary><div class="ws-fields ws-one"><label>First free label on the sheet<select id="startPosition"></select></label>
<label>Labels to print<select id="printScope"><option value="selected">Selected records</option><option value="all">All printable records</option></select></label></div>
<label class="ws-check"><input type="checkbox" id="showProduct" checked><span>Print the product line</span></label>
<div class="ws-fields ws-one"><label>Order caption<input data-caption="order" maxlength="14"></label><label>Near-by caption<input data-caption="nearby" maxlength="14"></label><label>Product caption<input data-caption="product" maxlength="14"></label></div>
<label class="ws-check"><input type="checkbox" id="colorAccent"><span>Green accent (colour printer)</span></label>
<p class="ws-note">Print one calibration sheet on plain paper before using label stock.</p><div class="ws-actions"><button class="small-btn" type="button" data-calibration="A4">Calibration: A4</button><button class="small-btn" type="button" data-calibration="CUSTOM" hidden>Calibration: 190.5 × 254 mm</button></div></details>
</section>
<section class="ws-panel" aria-label="Sheet preview"><div class="ws-pager"><button class="small-btn" type="button" id="sheetPrev">Previous</button><span id="sheetInfo" role="status"></span><button class="small-btn" type="button" id="sheetNext">Next</button><span class="ws-note" id="checkNote"></span></div><div id="sheet" class="ws-sheet" tabindex="0" role="region" aria-label="Label sheet as it prints"></div></section>
</div>
<section class="ws-panel" id="labelRecords"></section></div>` });

ws("/workspace/money-orders/", { title: wsTitle("Money Orders"), active: "money-orders", heading: "Money Orders", extraScripts: ["/src/workspace/money-orders.ts"], body: `${batchBar}
<div id="moWork" hidden>
<div class="ws-metrics ws-small">${mini("moEligible", "ws-t-green", "Ready")}${mini("moAmount", "ws-t-gold", "Net remittance")}${mini("moFix", "ws-t-red", "Need correction")}${mini("moCount", "ws-t-blue", "Forms needed")}</div>
<section class="ws-panel ws-controls" aria-label="Sender"><div id="senderBox" class="ws-sender"></div></section>
<p class="ws-empty" id="moNone" hidden>This batch has no VPL, VPP or COD articles.</p>
<section class="ws-panel" id="moRecords"></section>
<section class="ws-panel" id="moOutput" hidden></section></div>
<section class="ws-panel" id="moTransfer" hidden><h2>Money transfer (M.O.B)</h2><p class="ws-note">A transfer of your own money. It needs no file and no article number.</p><div id="mobBody"></div></section>
${MO_ENABLED ? "" : `<div class="ws-empty" id="moGated"><b>Preview and printing: coming soon.</b><br>They open after the printed form and its use have been confirmed. Until then this page checks your records and amounts only.</div>`}` });

ws("/workspace/tracking/", { title: wsTitle("Tracking"), active: "tracking", heading: "Tracking", extraScripts: ["/site/tracker.js", "/src/workspace/tracking.ts"], body: `${batchBar}
<section class="ws-panel" id="dispatchBox" hidden aria-labelledby="dispatchTitle"><h2 id="dispatchTitle">Dispatch</h2><p id="dispatchCount" class="ws-count" role="status"></p>
<form id="dispatchForm"><div class="ws-fields"><label>Dispatch date<input type="date" id="dispatchDate"></label></div>
<label class="ws-check" hidden><input type="checkbox" id="dispatchFromFile"><span id="dispatchFileNote"></span></label>
<label class="ws-check"><input type="checkbox" id="dispatchSure"><span>These articles were handed over at the post office. Importing a file or printing labels does not record a dispatch.</span></label>
<div class="ws-actions"><button class="ws-btn primary" type="submit" id="dispatchGo" disabled>Confirm dispatch</button></div>
<details><summary>Choose articles</summary><div id="dispatchRecords"></div></details></form>
<p class="form-status" id="dispatchStatus" role="status"></p>
<div class="ws-ask" id="dispatchAgain" hidden><span id="dispatchAgainNote"></span> <button class="small-btn" type="button" id="dispatchAgainGo">Record as re-forwarded dispatches</button></div></section>
<div id="trackNotes" aria-live="polite"></div>
<div class="dash-grid" id="trackSummary" aria-live="polite"></div>
${trackPart('<form id="filters"', '<div class="table-wrap"').replace('<label>Status<select name="status">', '<label>Batch<select name="batch" id="filterBatch"><option value="">All shipments</option></select></label><label>Status<select name="status">')}
<div class="cta-row" id="bandChips" role="group" aria-label="Filter by aging level"></div>
${trackPart('<div class="table-wrap"', '<div class="cta-row"><button class="button btn-gold" id="makeComplaint"')}
<div class="cta-row"><button class="ws-btn gold" id="makeComplaint" type="button" disabled>Prepare complaint for selected</button><button class="ws-btn" id="trackExport" type="button">Export as CSV</button><a class="ws-btn" href="${OFFICIAL_TRACK}" rel="noopener noreferrer" target="_blank">Official tracking page</a></div>
<p id="actionMsg" class="form-status" role="status"></p>
<p class="ws-note">Statuses are the ones you record or import, always with their source and time. ePost.pk does not read the postal tracking system.</p>
${trackPart('<details class="card" open><summary><b>Add one shipment</b>', '<details class="card" id="importBox">').replace('<details class="card" open>', '<details class="card">')}
${trackPart('<details class="card" id="statusBox">', '<h2>Your shipments</h2>').replace('Update statuses from a tracking file you already have', 'Update statuses or payments from a file').replace('unknown statuses are rejected, never guessed.</p>', 'unknown statuses are rejected, never guessed.</p><p>For payments, add a column named <b>Amount received</b>; Payment date, Reference and Dispatch date are optional. You see the result before anything is recorded, and the same file is never counted twice.</p>')}
${trackPart('<details class="card" id="settingsBox" hidden>', '<p class="hint" id="modeNote">')}` });

ws("/workspace/complaints/", { title: wsTitle("Complaints"), active: "complaints", heading: "Complaints", extraScripts: ["/site/complaints.js", "/site/complaint-new.js"], body: `<section class="ws-panel" aria-labelledby="newTitle"><h2 id="newTitle">Pending deliveries</h2>
<div class="ws-filters"><label>Search<input type="search" id="eligibleSearch" placeholder="Article, name, city" maxlength="60"></label><label>Batch<select id="eligibleBatch"><option value="">All shipments</option></select></label></div>
<form id="newComplaint"><div class="ws-table" tabindex="0" role="region" aria-label="Shipments pending delivery"><table><thead><tr><th scope="col"><input type="checkbox" id="eligibleAll" aria-label="Select all on this page"></th><th scope="col">Article number</th><th scope="col">Dispatched</th><th scope="col">Age</th><th scope="col">Status</th><th scope="col">Receiver / destination</th></tr></thead><tbody id="eligibleRows"></tbody></table></div>
<p class="ws-empty" id="eligibleEmpty" hidden></p>
<div class="ws-pager"><button class="small-btn" type="button" id="eligiblePrev">Previous</button><span id="eligibleInfo" role="status"></span><button class="small-btn" type="button" id="eligibleNext">Next</button></div>
<p class="ws-note" id="eligibleLeft"></p>
<div class="ws-fields"><label>Complaint type<select name="kind"><option value="delay">Delay in delivery</option><option value="nodelivery">Marked delivered but not received</option><option value="conduct">Staff conduct</option><option value="other">Other</option></select></label><label class="ws-wide">What happened (optional)<textarea name="reason" rows="2" maxlength="1500"></textarea></label></div>
<div class="ws-actions"><button class="ws-btn primary" type="submit" id="newComplaintGo" disabled>Prepare draft</button></div><p class="form-status" id="newComplaintMsg" role="status"></p></form></section>
<div id="cmpManaged" hidden><h2>Your complaints</h2><p class="ws-note">ePost.pk prepares the text; you submit it through the official channel and record the reference you are given.</p><div id="cmpDue" aria-live="polite"></div><div id="cmpList"></div>
<div class="cta-row"><button class="ws-btn" id="cmpExport" type="button">Export complaints as CSV</button><a class="ws-btn gold" href="${OFFICIAL_COMPLAINTS}" rel="noopener noreferrer" target="_blank">Open official complaint page</a></div><p id="cmpMsg" class="form-status" role="status"></p></div>` });

const shipFilters = (id, payment = true) => `<form id="${id}" class="ws-filters"><label>Search<input type="search" name="q" placeholder="Article, name, city" maxlength="60"></label><label>Status<select name="status"><option value="">All</option><option value="unverified">Pending verification</option><option value="transit">In transit</option><option value="delivered">Delivered</option><option value="returned">Returned</option><option value="cancelled">Cancelled</option></select></label>${payment ? `<label>Payment<select name="payment"><option value="">All</option><option value="pending">Pending</option><option value="received">Received</option><option value="none">No amount</option></select></label>` : ""}<label>Dispatched from<input type="date" name="from"></label><label>to<input type="date" name="to"></label></form>`;
const shipTable = (id, label) => `<div class="ws-panel"><div class="ws-table" tabindex="0" role="region" aria-label="${label}"><table><thead><tr><th scope="col">Article number</th><th scope="col">Dispatched</th><th scope="col">Age / level</th><th scope="col">Shipment status</th><th scope="col">Payment status</th><th scope="col">Recipient / destination</th><th scope="col" class="num">Amount (PKR)</th><th scope="col">Official tracking</th></tr></thead><tbody id="${id}"></tbody></table></div><div class="ws-empty" id="${id}Empty" hidden></div><div class="ws-pager"><button class="small-btn" type="button" data-pager="prev">Previous</button><span role="status" data-pager="info"></span><button class="small-btn" type="button" data-pager="next">Next</button></div></div>`;

ws("/workspace/shipments/", { title: wsTitle("Shipments"), active: "shipments", heading: "Shipments", extraScripts: ["/site/registers.js"], body: `<p class="ws-note">Every shipment you recorded or imported, with the status you recorded and its age. Add, import and update shipments in <a href="/workspace/tracking/" style="text-decoration:underline">Tracking</a>.</p>
<div class="ws-metrics" id="shipStats">${metric("kTotal", "ws-t-green", "package-navy", "Shipments")}${metric("kTransit", "ws-t-blue", "truck-blue", "Awaiting delivery")}${metric("kDelivered", "ws-t-green", "check-navy", "Delivered")}${metric("kReturned", "ws-t-red", "undo-red", "Returned")}</div>
${shipFilters("shipFilters")}${shipTable("shipRows", "Your shipments")}
<div class="ws-actions"><a class="ws-btn" id="shipExport" href="/api/shipments/export">Export as CSV</a></div>` });

ws("/workspace/payments/", { title: wsTitle("Payments"), active: "payments", heading: "Payments", extraScripts: ["/site/payments.js"], body: `<p class="ws-note">Record what you received for each shipment. ePost.pk keeps the record only; it moves no money.</p>
<div class="ws-metrics" id="payStats">${metric("kOut", "ws-t-gold", "file-text-navy", "Open")}${metric("kRecv", "ws-t-green", "coins-navy", "Received")}${metric("kRet", "ws-t-blue", "undo-red", "Closed by return")}${metric("kDecide", "ws-t-red", "triangle-alert-amber", "Needs your decision")}</div>
<form id="payFilters" class="ws-filters"><label>Search<input type="search" name="q" placeholder="Article, name, city" maxlength="60"></label><label>Show<select name="money"><option value="due" selected>Open</option><option value="conflict">Needs your decision</option><option value="received">Received</option><option value="returned">Closed by return</option><option value="any">All with an amount</option></select></label><label>Dispatched from<input type="date" name="from"></label><label>to<input type="date" name="to"></label></form>
<div class="ws-panel"><div class="ws-table" tabindex="0" role="region" aria-label="Payments by shipment"><table><thead><tr><th scope="col">Article number</th><th scope="col">Dispatched</th><th scope="col">Shipment</th><th scope="col">Payment</th><th scope="col" class="num">Expected</th><th scope="col" class="num">Received</th><th scope="col" class="num">Open</th><th scope="col">Action</th></tr></thead><tbody id="payRows"></tbody></table></div><div class="ws-empty" id="payRowsEmpty" hidden></div><div class="ws-pager"><button class="small-btn" type="button" data-pager="prev">Previous</button><span role="status" data-pager="info"></span><button class="small-btn" type="button" data-pager="next">Next</button></div></div>
<div class="ws-actions"><a class="ws-btn" href="/workspace/tracking/#statusBox">Use a payments file</a><a class="ws-btn" id="payExport" href="/api/payments/export">Export payment history</a></div>
<dialog class="ws-dialog" id="payDialog" aria-labelledby="payTitle"><div class="ws-dialog-form"><h2 id="payTitle"></h2><p id="paySummary"></p>
<form id="payForm"><div class="ws-fields"><label>Amount received (Rs.)<input type="number" name="amount" min="0.01" step="any" inputmode="decimal" required></label><label>Date received<input type="date" name="day"></label><label>Reference (optional)<input name="ref" maxlength="60" autocomplete="off"></label></div><div class="ws-actions"><button class="ws-btn primary" type="submit">Record payment</button></div></form>
<form id="payAccept" hidden><p id="payAcceptText"></p><div class="ws-fields"><label class="ws-wide">Reason<input name="note" minlength="3" maxlength="300" required autocomplete="off"></label></div><div class="ws-actions"><button class="ws-btn" type="submit">Accept as settled</button></div></form>
<p class="form-status" id="payMsg" role="status"></p><h3>History</h3><ul id="payHistory"></ul><div class="ws-actions"><button class="ws-btn" type="button" id="payClose">Close</button></div></div></dialog>` });

ws("/workspace/plan/", { title: wsTitle("Plan and usage"), active: "plan", heading: "Plan and usage", extraScripts: ["/site/plan.js"], body: `<section class="ws-panel" aria-labelledby="planTitle"><h2 id="planTitle">Your plan</h2><p class="ws-count" id="planNow" role="status">Loading…</p><p class="ws-note" id="usageMonth"></p><div class="dash-grid" id="usageGrid"></div><p class="ws-note" id="batchNote"></p><p class="ws-note">A label or Money Order is counted once. Printing or downloading the same one again is not counted.</p></section>
<section class="ws-panel" aria-labelledby="compareTitle"><h2 id="compareTitle">Compare plans</h2><div class="ws-table" id="planTable" tabindex="0" role="region" aria-label="Plan comparison"></div><p class="ws-note"><b id="fairUse"></b></p></section>
<section class="ws-panel" aria-labelledby="upgradeTitle"><h2 id="upgradeTitle">Request upgrade</h2><p class="ws-note">Online payment is not active: nothing is charged here. The administrator arranges payment with you and changes your plan.</p><form id="upgradeForm"><div class="ws-fields"><label>Plan<select id="upgradePlan"></select></label><label class="ws-wide">Message (optional)<input id="upgradeNote" maxlength="200" autocomplete="off"></label></div><div class="ws-actions"><button class="ws-btn primary" type="submit" disabled>Request upgrade</button></div><p class="form-status" id="upgradeMsg" role="status"></p></form></section>` });

ws("/workspace/settings/", { title: wsTitle("Settings"), active: "settings", heading: "Settings", extraScripts: ["/site/account.js", "/src/workspace/sender-settings.ts"], body: `<div class="page" style="padding:0"><p class="lede">Signed in as <b id="acctEmail"></b>.</p>
<h2>Profile and business details</h2>
<form class="form" id="profileForm" aria-label="Profile"><label>Your name<input name="name" maxlength="80" required></label><label>Account type<select name="type"><option value="individual">Individual</option><option value="business">Business</option></select></label>
<label>Business name<input name="businessName" maxlength="120"></label><label>Contact person<input name="contactName" maxlength="80"></label><label>Phone<input name="phone" maxlength="30" autocomplete="tel"></label><label>City<input name="city" maxlength="60"></label><label>Province<input name="province" maxlength="60"></label><label>Website<input name="website" maxlength="120"></label>
<p class="hint">Do not enter a national ID number (CNIC) here.</p><button class="button btn-green" type="submit">Save profile</button><p class="form-status" role="status"></p></form>
<div id="bizBox"><h2 id="bizTitle">Registered business</h2><p class="notice">${BUSINESS_NOTICE}</p>
<details id="bizDetails"><summary id="bizSummary">Register as a business</summary><form class="form" id="bizForm" aria-label="Registered business"><label>Registered business name<input name="name" required maxlength="80" autocomplete="organization"></label><label>Registered business address<input name="address" required maxlength="200"></label><label>City<input name="city" required maxlength="60"></label><label>Province<input name="province" maxlength="60"></label><label>Postal code<input name="postalCode" maxlength="10"></label><label>Contact number<input name="phone" required maxlength="20"></label><label>WhatsApp number<input name="whatsapp" maxlength="20"></label><button class="button btn-green" type="submit" disabled>Register</button><p class="form-status" role="status"></p></form></details>
<ul id="bizRequests" class="activity"></ul></div>
<h2>Change email</h2><form class="form" id="emailForm" aria-label="Change email"><label>New email address<input type="email" name="email" required maxlength="160" autocomplete="email"></label><p class="hint">We send a link to the new address to confirm that it is yours. Business accounts also need administrator approval.</p><button class="button btn-green" type="submit" disabled>Request email change</button><p class="form-status" role="status"></p></form>
<h2 id="senders">Senders on labels</h2><p>Labels and Money Orders print the sender chosen here. Sender columns in an uploaded file are not used.</p>
<div id="senderBox" class="ws-sender"></div><p class="form-status ok" id="senderStatus" role="status"></p>
<h2>Change password</h2>
<form class="form" id="pwForm" aria-label="Change password"><label>Current password<input type="password" name="current" required autocomplete="current-password"></label><label>New password<input type="password" name="next_password" required minlength="10" maxlength="128" autocomplete="new-password"></label><label>Repeat the new password<input type="password" name="again" required minlength="10" maxlength="128" autocomplete="new-password"></label><button class="button btn-green" type="submit">Change password</button><p class="form-status" role="status"></p></form>
<h2>Your data</h2><p>Download everything stored in your account, or delete the account and all of its data.</p><div class="cta-row"><button class="button btn-line" type="button" id="exportBtn">Download my data</button></div>
<form class="form" id="deleteForm" aria-label="Delete account"><label>Password<input type="password" name="password" required autocomplete="current-password"></label><label class="check"><input type="checkbox" name="sure"><span>Delete my account and all its data permanently.</span></label><button class="button" style="background:#a52e2d;color:#fff" type="submit">Delete my account</button><p class="form-status" role="status"></p></form></div>` });
add("/admin/", { title: "Administration | ePost.pk", description: "ePost.pk administration.", extraScripts: ["/site/admin.js"], body: `<div class="page wide"><h1>Administration</h1><p class="lede">Customer accounts and usage counts only. Shipment records, complaint text, profiles and mappings are never shown here. Every view and action on this page is recorded in the administrator log. Online payment is not enabled.</p>
<h2>Plans</h2><p class="hint">Customers per plan, and the price and allowances of each. Leave a print-job limit empty for no fixed limit.</p><div class="table-wrap" tabindex="0" role="region" aria-label="Table 1"><table><thead><tr><th>Plan</th><th>Customers</th><th>Price (PKR/month)</th><th>Labels/job</th><th>Labels/month</th><th>MO/job</th><th>MO/month</th><th>Tracked/month</th><th>Complaints/month</th><th>Payments</th><th>Priority</th><th>Fair use</th><th>On sale</th><th></th></tr></thead><tbody id="planRows"></tbody></table></div><p id="planMsg" class="form-status" role="status"></p>
<h2>Upgrade requests</h2><div class="table-wrap" tabindex="0" role="region" aria-label="Table 2"><table><thead><tr><th>Customer</th><th>Plan asked</th><th>Message</th><th>When</th><th></th></tr></thead><tbody id="upgradeRows"></tbody></table></div>
<h2>Profile change requests</h2><div class="table-wrap" tabindex="0" role="region" aria-label="Table 3"><table><thead><tr><th>Customer</th><th>Registered now</th><th>Asked for</th><th>Email confirmed</th><th></th></tr></thead><tbody id="changeRows"></tbody></table></div><p id="changeMsg" class="form-status" role="status"></p>
<h2>Platform overview</h2><div class="card-grid" id="adminStats"></div>
<h2>Usage across customers</h2><div class="card-grid" id="adminUsage"></div>
<h2>Customers</h2><form id="search" class="early-form" style="background:none;padding:0"><input id="q" type="search" aria-label="Search customers" placeholder="Search email or name" style="background:#fff;border:1.5px solid #9aa89f"><button class="small-btn" type="submit">Search</button></form><p id="userTotal" class="hint"></p>
<div class="table-wrap" tabindex="0" role="region" aria-label="Table 4"><table><thead><tr><th>Email</th><th>Name</th><th>Type</th><th>Status</th><th>Confirmed</th><th>Created</th><th>Shipments</th><th>Labels</th><th>Money Orders</th><th>Complaints prepared</th><th>Label sizes</th><th>Plan</th><th>Support</th></tr></thead><tbody id="userRows"></tbody></table></div><p id="adminMsg" class="form-status" role="status"></p>
<dialog id="subDialog" class="ws-dialog" aria-labelledby="subTitle"><form class="form" id="subForm" style="max-width:520px;padding:16px"><h2 id="subTitle">Plan</h2><label>Plan<select name="plan"></select></label><label>Start date<input type="date" name="start"></label><label>Expiry date (empty: no expiry)<input type="date" name="expires"></label><label class="check"><input type="checkbox" name="trial"><span>Trial access (needs an expiry date)</span></label><p class="hint">Own allowances for this customer (fair-use exception). Empty keeps the plan's figure.</p><div id="subOverrides"></div><label>Note<input name="note" maxlength="200"></label><p class="hint" id="subUsage"></p><div class="cta-row"><button class="button btn-green" type="submit">Save plan</button><button class="button btn-line" type="button" id="subClose">Close</button></div><p class="form-status" id="subMsg" role="status"></p></form></dialog>
<h2>Early-access list</h2><p class="hint">Sign-ups are never turned into accounts automatically; a customer registers themselves.</p><div class="table-wrap" tabindex="0" role="region" aria-label="Table 5"><table><thead><tr><th>Email</th><th>Business</th><th>Interest</th><th>Agreed</th><th>Account</th></tr></thead><tbody id="earlyRows"></tbody></table></div>
<h2>Administrator log</h2><p class="hint">Latest 100 entries: who looked at or changed what.</p><div class="table-wrap" tabindex="0" role="region" aria-label="Table 6"><table><thead><tr><th>When</th><th>Administrator</th><th>Action</th><th>Customer</th><th>Details</th></tr></thead><tbody id="auditRows"></tbody></table></div></div>` });

const notFound = layout({ path: "/404", title: "Page not found | ePost.pk", description: "Page not found.", body: `<div class="page"><h1>Page not found</h1><p class="lede">That page does not exist.</p><div class="cta-row"><a class="button btn-gold" href="/">Go to the homepage</a></div></div>` });

// Retired pages (EPOST-006A): the Worker redirects these bookmarks into the workspace; their old HTML must not linger in the build.
export const LEGACY_REDIRECTS = { "/dashboard": "/workspace/", "/account": "/workspace/settings/", "/app": "/workspace/labels/" };
// The browser/PDF regression suites drive the print engine through this development-only page. It is not a build input (vite.config.ts), so no
// deployed site contains it; in production the Worker answers /app/ with a redirect to the Labels module.
const harnessHtml = workspaceLayout({ path: "/app/", title: "Labels | ePost.pk workspace", active: "labels", heading: "Print engine", siteCss: false, extraCss: ["/src/harness.css"], extraScripts: ["/src/boot.ts"], body: `<div id="app"></div>` });
const outputs = [...pages, ...wsPages, ["/app/", harnessHtml]].map(([path, html]) => [path, safeForms(html)]);
const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].replaceAll("\\", "/").split("/").pop());
if (isMain) {
  for (const [path, html] of outputs) {
    const file = path === "/" ? "index.html" : join(path.slice(1), "index.html");
    mkdirSync(dirname(file) || ".", { recursive: true });
    writeFileSync(file, html);
  }
  for (const dir of ["dashboard", "account"]) rmSync(dir, { recursive: true, force: true });
  writeFileSync("404.html", notFound);
  console.log(`wrote ${outputs.length + 1} pages`);
}
export const PAGES = [...pages.map(([p]) => p), "/404"];
export const WORKSPACE_PAGES = wsPages.map(([p]) => p);
export const HTML = Object.fromEntries([...outputs, ["/404", notFound]]);
