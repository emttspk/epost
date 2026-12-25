// Generates the public HTML pages (committed output). Run: node scripts/build-pages.mjs
// Copy rules (AGENTS.md): four service names only, no internal form identifiers, no live-integration claims, demonstration data labelled.
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const OFFICIAL_TRACK = "https://ep.gov.pk/track.asp";
const OFFICIAL_COMPLAINTS = "https://ep.gov.pk/complaints.asp";
const logo = (cls = "", w = 211, h = 70) => `<picture><source type="image/webp" srcset="/assets/brand/epost-logo-640.webp 640w, /assets/brand/epost-logo-1086.webp 1086w" sizes="${w}px"><img ${cls ? `class="${cls}" ` : ""}src="/assets/brand/epost-logo.png" alt="ePost.pk" width="${w}" height="${h}"></picture>`;
const icon = (name) => `<img src="/assets/icons/${name}.png" alt="" width="48" height="48">`;

function layout({ path, title, description, body, extraScripts = [], mainClass = "" }) {
  const nav = [["/#services", "Products"], ["/#how", "How it works"], ["/early-access/", "Early access"], ["/help/", "Help"]]
    .map(([href, label]) => `<a href="${href}">${label}</a>`).join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<meta name="description" content="${description}">
<meta name="theme-color" content="#062e23">
<link rel="canonical" href="https://epost.pk${path}">
<meta property="og:title" content="${title}"><meta property="og:description" content="${description}"><meta property="og:type" content="website"><meta property="og:url" content="https://epost.pk${path}">
<link rel="icon" type="image/png" href="/assets/icons/package-green.png">
<link rel="stylesheet" href="/site/site.css">
</head>
<body>
<a class="skip-link" href="#main">Skip to content</a>
<div class="topnote">Free early access · Demonstration data is always labelled · Independent software, not affiliated with Pakistan Post</div>
<header class="site-header">
  <a class="brand" href="/" aria-label="ePost.pk home">${logo()}</a>
  <nav id="site-nav" aria-label="Main navigation">${nav}</nav>
  <div class="header-actions"><a class="sign" href="/login/">Sign in</a><a class="button header-cta" href="/early-access/">Start free</a><button class="menu-toggle" type="button" aria-expanded="false" aria-controls="site-nav">Menu</button></div>
</header>
<main id="main"${mainClass ? ` class="${mainClass}"` : ""}>
${body}
</main>
<footer>
  <div>${logo("", 170, 57)}<p>Independent software for businesses that use Pakistan Post. ePost.pk is not affiliated with, endorsed by or connected to Pakistan Post. Postal booking, delivery, complaints and money order issuance remain with the postal operator.</p><small>Dashboard figures on this site are demonstration data.</small></div>
  <div class="foot-links"><b>Products</b><a href="/tracking/">Tracking</a><a href="/complaints/">Complaints</a><a href="/labels/">Labels</a><a href="/money-orders/">Money Orders</a></div>
  <div class="foot-links"><b>ePost.pk</b><a href="/early-access/">Free early access</a><a href="/help/">Help and contact</a><a href="/privacy/">Privacy policy</a><a href="/terms/">Terms of use</a></div>
</footer>
<script type="module" src="/site/site.js"></script>
${extraScripts.map((src) => `<script type="module" src="${src}"></script>`).join("\n")}
</body>
</html>
`;
}

const badge = (kind, text) => `<span class="badge ${kind}">${text}</span>`;
const service = (id, cls, href, ic, name, line, status) => `<a class="service ${cls}" id="${id}" href="${href}"><div><div class="service-title">${icon(ic)}<h2>${name}</h2></div>${status}</div><div class="service-bottom"><p>${line}</p><img class="round-arrow" src="/assets/icons/arrow-right-green.png" alt="" width="34" height="34"></div></a>`;
const status = (cls, label, kind) => `<span class="status ${cls}">${kind ? `<img src="/assets/icons/${kind}.png" alt="" width="14" height="14">` : ""}${label}</span>`;

const home = `
<section class="hero" aria-labelledby="hero-title">
  <div class="hero-copy">
    <h1 id="hero-title">Labels,<br> Money Orders,<br> Tracking <span>&amp;</span><br> Complaints</h1>
    <p class="hero-label">Built for businesses using Pakistan Post.</p>
    <p class="hero-description">Track shipments, follow up on delays, manage complaints and reconcile payments. Print your labels and money orders in one workspace.</p>
    <div class="hero-actions">
      <a class="button hero-primary" href="/tracking/">Track shipments<img src="/assets/icons/arrow-right-green.png" alt="" width="20" height="20"></a>
      <a class="button hero-secondary" href="/complaints/">Lodge complaints</a>
    </div>
    <p class="independence">Independent software, not affiliated with Pakistan Post.</p>
  </div>
  <div class="hero-image"><picture><source type="image/webp" srcset="/assets/hero/dispatch-workspace-640.webp 640w, /assets/hero/dispatch-workspace-960.webp 960w, /assets/hero/dispatch-workspace-1536.webp 1536w" sizes="(max-width:760px) 100vw, 61vw"><img src="/assets/hero/dispatch-workspace-960.webp" alt="Illustration of a Pakistani dispatch shop with a laptop, a normal A4 laser printer, a thermal barcode printer, parcels and a prepared shipping sheet." width="1536" height="1024" fetchpriority="high"></picture></div>
</section>
<section id="services" class="services container" aria-label="Four postal business tools">
  ${service("tracking", "premium", "/tracking/", "map-pin-green", "Tracking", "Track shipments", badge("early", "Early access · your own records"))}
  ${service("complaints", "premium", "/complaints/", "message-square-green", "Complaints", "Lodge complaints", badge("early", "Early access · draft and handoff"))}
  ${service("labels", "entry", "/labels/", "printer-green", "Labels", "Print shipping labels", badge("early", "Early access · works in your browser"))}
  ${service("money-orders", "entry", "/money-orders/", "coins-amber", "Money Orders", "Prepare Money Orders", badge("soon", "Coming soon"))}
</section>
<section class="container" aria-labelledby="print-title" style="margin-block:10px 40px">
  <div class="card-grid">
    <article class="card"><h3 id="print-title">Works with the printers you already have</h3><p>Prepare A4 sheets for a normal laser printer, with Code 128 barcodes on every label. Your files are processed in your browser, not uploaded.</p></article>
    <article class="card"><h3>Your details, your labels</h3><p>Sender and recipient details come only from your own spreadsheet or your saved sender profile. Nothing is filled in for you.</p></article>
    <article class="card"><h3>Honest about what is live</h3><p>Early-access tools are marked. Anything that needs a postal-system connection is shown as coming soon, never simulated.</p></article>
  </div>
</section>
<section class="dashboard-section container" id="dashboard" aria-labelledby="dashboard-title">
  <div class="section-heading"><h2 id="dashboard-title">Your shipment and payment dashboard</h2><p>Manage follow-ups, aging shipments and reconcile money received.</p></div>
  <div class="dashboard-frame">
    <aside class="dash-sidebar" aria-label="Illustrative workspace navigation">
      <div class="dash-brand">${logo("", 155, 52)}</div>
      <div class="dash-nav"><div class="nav-active"><img src="/assets/icons/house-green.png" alt="" width="22" height="22">Dashboard</div><div><img src="/assets/icons/map-pin-white.png" alt="" width="22" height="22">Tracking</div><div><img src="/assets/icons/message-square-white.png" alt="" width="22" height="22">Complaints</div><div><img src="/assets/icons/package-white.png" alt="" width="22" height="22">Shipments</div><div><img src="/assets/icons/coins-white.png" alt="" width="22" height="22">Payments</div><div><img src="/assets/icons/file-text-white.png" alt="" width="22" height="22">Money Orders</div><div><img src="/assets/icons/printer-white.png" alt="" width="22" height="22">Labels</div><div><img src="/assets/icons/settings-white.png" alt="" width="22" height="22">Settings</div></div>
    </aside>
    <div class="dashboard-main">
      <p class="sample-note"><b>Demonstration data</b> · not real shipments, payments or customers</p>
      <div class="metrics">
        <article class="metric tint-green"><img src="/assets/icons/package-green.png" alt="" width="37" height="37"><div><span>Shipments</span><strong>248</strong></div></article>
        <article class="metric tint-green"><img src="/assets/icons/coins-green.png" alt="" width="37" height="37"><div><span>Payments received</span><strong>Rs. 82,450</strong></div></article>
        <article class="metric tint-gold"><img src="/assets/icons/file-text-green.png" alt="" width="37" height="37"><div><span>Money orders pending</span><strong>Rs. 31,200</strong></div></article>
        <article class="metric tint-red"><img src="/assets/icons/triangle-alert-red.png" alt="" width="37" height="37"><div><span>Needs follow-up</span><strong>12</strong></div></article>
      </div>
      <div class="dashboard-lower">
        <div class="table-panel" tabindex="0" role="region" aria-label="Demonstration shipments table; scroll horizontally on small screens">
          <table><thead><tr><th scope="col">Article reference</th><th scope="col">Age</th><th scope="col">Shipment status</th><th scope="col">Payment status</th><th scope="col" class="amount">Amount (PKR)</th></tr></thead><tbody>
          <tr><td>VPL-DEMO-01</td><td>3 days</td><td>${status("received", "Delivered", "check-green")}</td><td>${status("received", "Received", "check-green")}</td><td class="amount">Rs. 550</td></tr>
          <tr><td>VPP-DEMO-02</td><td>9 days</td><td>${status("transit", "In transit", "truck-blue")}</td><td>${status("pending", "Pending")}</td><td class="amount">Rs. 1,250</td></tr>
          <tr><td>VPL-DEMO-03</td><td>15 days</td><td>${status("returned", "Returned", "undo-red")}</td><td>${status("returned", "Returned")}</td><td class="amount">Rs. 850</td></tr>
          <tr><td>RL-DEMO-04</td><td>5 days</td><td>${status("received", "Delivered", "check-green")}</td><td>${status("pending", "Pending")}</td><td class="amount">Rs. 2,400</td></tr>
          </tbody></table>
          <p class="table-caption">Four demonstration rows; the summary values above are not totals of these rows.</p>
        </div>
        <div class="side-panels">
          <article class="mini-panel"><h3><img src="/assets/icons/package-green.png" alt="" width="23" height="23">Shipment aging</h3><strong>Review shipments aged 15 days</strong><div class="warning"><img src="/assets/icons/triangle-alert-amber.png" alt="" width="17" height="17">Example reminder, set by you</div></article>
          <article class="mini-panel"><h3><img src="/assets/icons/message-square-green.png" alt="" width="23" height="23">Complaint management</h3><strong>1 draft for review</strong><p>Review it, then submit through the official channel.</p></article>
          <article class="mini-panel"><h3><img src="/assets/icons/coins-green.png" alt="" width="23" height="23">Money order reconciliation</h3><dl><dt>Received</dt><dd>Rs. 82,450</dd><dt>Outstanding</dt><dd>Rs. 31,200</dd><dt>Returned</dt><dd>Rs. 850</dd></dl></article>
        </div>
      </div>
    </div>
  </div>
  <p class="capability-note">This dashboard is a demonstration. Statuses and payments will come only from records you enter or authorised sources. No live postal integration is shown or implied.</p>
</section>
<section id="how" class="container how"><h2>Prepare, print, book and follow up</h2><div class="flow"><div><img src="/assets/icons/file-text-green.png" alt="" width="31" height="31"><b>Import shipments</b><span>Enter or import your own records.</span></div><div><img src="/assets/icons/printer-green.png" alt="" width="31" height="31"><b>Prepare &amp; print</b><span>Prepare shipping labels on your own printer.</span></div><div><img src="/assets/icons/package-green.png" alt="" width="31" height="31"><b>Book at the post office</b><span>Booking stays with the postal operator.</span></div><div><img src="/assets/icons/map-pin-green.png" alt="" width="31" height="31"><b>Follow up</b><span>Review shipment and payment records.</span></div></div></section>
<section id="early-access" class="container early"><div><h2>Start managing your postal business.</h2><p>Free early access. No payment details are asked for and no subscription is active.</p><form class="early-form" data-api="/api/early-access" aria-label="Join early access"><label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label><input type="email" name="email" required maxlength="160" autocomplete="email" placeholder="Your email address" aria-label="Email address"><input type="hidden" name="source" value="home"><label class="check"><input type="checkbox" name="consent" required><span>I agree to be contacted about early access (see the <a href="/privacy/">privacy policy</a>).</span></label><button class="button hero-primary" type="submit">Join free early access</button><p class="form-status" role="status" aria-live="polite"></p></form></div><div class="early-note">Free early access. Accounts are opened in stages; the labels tool works now without an account.</div></section>
`;

const pages = [];
const add = (path, page) => pages.push([path, layout({ path, ...page })]);

add("/", { title: "ePost.pk | Labels, Money Orders, Tracking & Complaints", description: "Independent software for businesses using Pakistan Post: print shipping labels, follow up shipments, prepare complaints and reconcile payments. Free early access.", body: home });

const product = (name, lead, availability, sections, cta) => `<div class="page"><p>${availability}</p><h1>${name}</h1><p class="lede">${lead}</p>${sections}<div class="cta-row">${cta}</div></div>`;

add("/tracking/", { title: "Tracking | ePost.pk", description: "Keep your own shipment records, see aging shipments and open the official Pakistan Post tracking page.", extraScripts: ["/site/tracker.js"], body: `<div class="page wide"><p>${badge("early", "Early access · customer-entered records")}</p><h1>Tracking</h1><p class="lede">Keep a notebook of your own shipments, see which ones are getting old and jump to the official tracking page.</p>
<div class="notice info"><b>How this works today.</b> You enter article numbers and statuses yourself; they are stored only in this browser. ePost.pk does not read the postal tracking system or its dashboards, so statuses are what <i>you</i> record after checking the official page. Automatic updates are coming soon.</div>
<form id="trackForm" class="form" style="max-width:none;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));align-items:end"><label>Article number<input name="article" required maxlength="40" autocomplete="off"></label><label>Booking date<input type="date" name="booked" required></label><label>Amount (PKR, optional)<input type="number" name="amount" min="0" step="1" inputmode="numeric"></label><label>Status you recorded<select name="status"><option value="unverified">Not checked yet</option><option value="transit">In transit</option><option value="delivered">Delivered</option><option value="returned">Returned</option></select></label><button class="button btn-green" type="submit">Add shipment</button></form>
<p><label>Flag shipments older than <select id="agingDays" aria-label="Aging threshold in days"><option>7</option><option>10</option><option selected>15</option><option>21</option><option>30</option></select> days (your own reminder, not an official delivery deadline)</label></p>
<div class="table-wrap" tabindex="0" role="region" aria-label="Your shipment notebook"><table><thead><tr><th scope="col">Article</th><th scope="col">Booked</th><th scope="col">Age</th><th scope="col">Status</th><th scope="col">Amount</th><th scope="col">Actions</th></tr></thead><tbody id="trackRows"></tbody></table></div>
<p id="trackEmpty" class="notice">No shipments yet. Add your first one above.</p>
<div class="cta-row"><button class="button btn-line" id="trackExport" type="button">Export as CSV</button><button class="button btn-line" id="trackClear" type="button">Clear this browser</button><a class="button btn-gold" href="${OFFICIAL_TRACK}" rel="noopener noreferrer" target="_blank">Open official Pakistan Post tracking</a></div></div>` });

add("/complaints/", { title: "Complaints | ePost.pk", description: "Prepare a clear complaint draft for review and hand it off to the official Pakistan Post complaint channel.", extraScripts: ["/site/complaints.js"], body: `<div class="page"><p>${badge("early", "Early access · draft and handoff")}</p><h1>Complaints</h1><p class="lede">Write a clear, complete complaint draft, review it, then submit it yourself through the official channel.</p>
<div class="notice info"><b>ePost.pk does not submit complaints.</b> It helps you prepare the text. A complaint exists only once the postal operator gives you a reference, so keep that reference with your records.</div>
<form id="complaintForm" class="form"><label>Complaint type<select name="kind"><option value="delay">Delay in delivery</option><option value="nodelivery">Marked delivered but not received</option><option value="payment">Payment or money order not received</option><option value="damaged">Damaged or opened parcel</option><option value="conduct">Staff conduct</option><option value="other">Other</option></select></label><label>Article number<input name="article" required maxlength="40" autocomplete="off"></label><label>Booking date<input type="date" name="booked"></label><label>Booking post office (optional)<input name="office" maxlength="80"></label><label>Earlier complaint reference (optional)<input name="previous" maxlength="40"></label><label>What happened?<textarea name="details" rows="6" required maxlength="1500"></textarea></label><button class="button btn-green" type="submit">Prepare draft</button></form>
<div id="draftResult" hidden><h2>Your draft</h2><label for="draftText" class="sr-only">Complaint draft text</label><textarea id="draftText" rows="10" style="width:100%;font:inherit;padding:12px;border:1.5px solid #9aa89f;border-radius:9px"></textarea><div class="cta-row"><button class="button btn-line" id="copyDraft" type="button">Copy draft</button><a class="button btn-gold" href="${OFFICIAL_COMPLAINTS}" rel="noopener noreferrer" target="_blank">Open official complaint page</a></div><p id="copyStatus" role="status"></p></div>
<p>The draft is created in your browser and is not stored or sent anywhere by ePost.pk.</p></div>` });

add("/labels/", { title: "Labels | ePost.pk", description: "Print Code 128 shipping labels on a normal A4 laser printer from your own spreadsheet. Free early access, works in your browser.", body: product("Labels", "Turn a spreadsheet into print-ready shipping labels, 18 to an A4 sheet, with a barcode on every label.", badge("early", "Early access · available now"), `<div class="card-grid"><div class="card"><h3>Your data only</h3><p>Choose columns from any CSV or Excel file. Sender details come from your file or your saved sender profile.</p></div><div class="card"><h3>Normal printers</h3><p>A4 sheets, 65 × 44 mm labels, 18 per sheet, plus a custom stock layout. PDF or browser print.</p></div><div class="card"><h3>Private by design</h3><p>Files are read in your browser and are not uploaded to ePost.pk.</p></div></div><div class="notice"><b>Before printing on pre-cut stock:</b> print one test sheet on plain paper and check it against your labels. Print alignment depends on your printer and driver, and ePost.pk has not verified output on every printer.</div>`, `<a class="button btn-gold" href="/app/">Open the label workspace</a><a class="button btn-line" href="/help/">Help</a>`) });

add("/money-orders/", { title: "Money Orders | ePost.pk", description: "Money order preparation and payment reconciliation are coming soon to ePost.pk.", body: product("Money Orders", "Prepare money order details and reconcile payments against your shipments.", badge("soon", "Coming soon"), `<div class="notice"><b>Not available yet.</b> Preparation is still being validated, and it will open only after the layout and the requirements for the printed forms have been checked. Join early access and we will tell you when it opens.</div><p>ePost.pk does not issue money orders or move money. Money orders are issued by Pakistan Post. The planned tool prepares details for you to print, and helps you compare payments received with your shipment records.</p>`, `<a class="button btn-gold" href="/early-access/">Join free early access</a>`) });

add("/early-access/", { title: "Free early access | ePost.pk", description: "Join free early access to ePost.pk. No payment details, no subscription.", body: `<div class="page"><h1>Free early access</h1><p class="lede">ePost.pk is in early access and free to use. There are no subscriptions and we do not ask for payment details.</p>
<div class="notice ok"><b>What you get now:</b> the label tool works in your browser today without an account. Joining the list tells us you want tracking, complaints and reconciliation tools when they open.</div>
<form class="form" data-api="/api/early-access" aria-label="Join early access"><label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label><label>Email address<input type="email" name="email" required maxlength="160" autocomplete="email"></label><label>Business name (optional)<input name="business" maxlength="100" autocomplete="organization"></label><label>What do you mainly need?<select name="interest"><option value="">Choose one (optional)</option><option>Tracking</option><option>Complaints</option><option>Labels</option><option>Money Orders</option><option>All of them</option></select></label><input type="hidden" name="source" value="early-access"><label class="check"><input type="checkbox" name="consent" required><span>I agree to be contacted about early access. I have read the <a href="/privacy/" style="text-decoration:underline">privacy policy</a>.</span></label><button class="button btn-green" type="submit">Join the list</button><p class="form-status" role="status" aria-live="polite"></p></form>
<p>This registers your interest only. No account is created and nothing is charged. Prices, if any, will be announced separately and are never applied without your agreement.</p></div>` });

add("/login/", { title: "Sign in | ePost.pk", description: "Accounts are not open yet. Join free early access.", body: `<div class="page"><h1>Sign in</h1><p class="lede">Accounts are not open yet.</p><div class="notice">There is nothing to sign in to at the moment. The label tool works without an account, and your sender profiles are saved in your own browser. Join the list to be told when accounts open.</div><div class="cta-row"><a class="button btn-gold" href="/early-access/">Join free early access</a><a class="button btn-line" href="/app/">Open the label workspace</a></div></div>` });

add("/help/", { title: "Help and contact | ePost.pk", description: "How ePost.pk works, answers to common questions and how to contact us.", body: `<div class="page"><h1>Help and contact</h1>
<h2>Common questions</h2>
<h3>Is ePost.pk part of Pakistan Post?</h3><p>No. ePost.pk is independent software. It is not affiliated with, endorsed by or connected to Pakistan Post. Booking, delivery, complaints and money orders remain with the postal operator.</p>
<h3>Does it track my parcels automatically?</h3><p>Not yet. Today you keep your own shipment records and open the official tracking page. Anything automatic will be announced when it exists and is allowed.</p>
<h3>Where do the sender details on my labels come from?</h3><p>Only from your spreadsheet columns or your saved sender profile, shown to you before you print. Nothing is filled in on your behalf.</p>
<h3>Are my files uploaded?</h3><p>No. The label tool reads your spreadsheet in your browser. See the <a href="/privacy/" style="text-decoration:underline">privacy policy</a>.</p>
<h3>Why is a label misaligned on my printer?</h3><p>Print a test sheet on plain paper, set the printer to 100% / actual size with headers and footers off, and compare it with your label stock.</p>
<h3>What does it cost?</h3><p>Early access is free. No subscription is active and no payment details are collected.</p>
<h2>Contact us</h2><p>Send a message and we will reply to the address you give.</p>
<form class="form" data-api="/api/contact" aria-label="Contact form"><label class="hp" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label><label>Your name<input name="name" required maxlength="80" autocomplete="name"></label><label>Email address<input type="email" name="email" required maxlength="160" autocomplete="email"></label><label>Message<textarea name="message" rows="5" required maxlength="1500"></textarea></label><label class="check"><input type="checkbox" name="consent" required><span>I agree that ePost.pk may use these details to reply to me (see the <a href="/privacy/" style="text-decoration:underline">privacy policy</a>).</span></label><button class="button btn-green" type="submit">Send message</button><p class="form-status" role="status" aria-live="polite"></p></form></div>` });

add("/privacy/", { title: "Privacy policy | ePost.pk", description: "What ePost.pk collects, what stays in your browser and how to ask for removal.", body: `<div class="page"><h1>Privacy policy</h1><p class="lede">Short version: your spreadsheets, sender profiles and shipment notes stay in your browser. We keep only the contact details you choose to send us.</p>
<h2>What stays in your browser</h2><p>Files you open in the label tool are read locally and are not uploaded. Sender profiles, saved column mappings and the shipment notebook are stored in your browser's local storage on your device. Clearing your browser data removes them. A national ID number (CNIC) is never saved in a sender profile.</p>
<h2>What we collect</h2><p><b>Early-access sign-up:</b> your email address, optionally a business name and your main interest, the time you agreed, and the page you signed up from. <b>Contact form:</b> your name, email address and message. We use these only to respond to you and to decide how to open access. We do not sell them or share them for advertising.</p>
<h2>What we do not do</h2><p>No advertising or analytics trackers, no third-party scripts and no cookies are used on this site. We do not ask for payment details.</p>
<h2>Technical logs</h2><p>The site is delivered by Cloudflare, which processes requests (such as IP address and browser type) to provide security and delivery, under its own terms.</p>
<h2>Retention and your choices</h2><p>We keep sign-up and contact details until early access ends or you ask us to delete them. To see, correct or remove your details, use the contact form on the <a href="/help/" style="text-decoration:underline">Help page</a>, and state the email address you used.</p>
<h2>Children</h2><p>The service is for businesses and is not directed at children.</p>
<h2>Changes</h2><p>We will update this page if what we collect changes, before the change takes effect.</p></div>` });

add("/terms/", { title: "Terms of use | ePost.pk", description: "Terms for using ePost.pk during free early access.", body: `<div class="page"><h1>Terms of use</h1><p class="lede">By using ePost.pk you agree to these terms. They apply during free early access.</p>
<h2>Independent service</h2><p>ePost.pk is independent software. It is not affiliated with, endorsed by or connected to Pakistan Post or any government body. We do not issue postal articles, tracking numbers, complaints references or money orders, and we do not access postal systems on your behalf.</p>
<h2>Early access</h2><p>The service is provided free, "as is", and may change, be limited or be withdrawn. Features marked "Coming soon" are not available. We may introduce paid plans later, but nothing is charged unless you separately agree to it.</p>
<h2>Your data and your responsibility</h2><p>You are responsible for the accuracy of the records you enter or import, for having the right to use the personal data of your customers, and for checking every label, draft and figure before you rely on it. Print one test sheet before using pre-cut stock: output depends on your printer and driver.</p>
<h2>Acceptable use</h2><p>Do not use the site to break the law, to send harmful content or automated requests, or to interfere with the service or other users.</p>
<h2>No guarantees</h2><p>To the extent permitted by law, we do not guarantee that the service is uninterrupted or error-free, and we are not liable for losses from missed, delayed or misdirected parcels, rejected labels or payment disputes.</p>
<h2>Contact</h2><p>Questions about these terms: use the contact form on the <a href="/help/" style="text-decoration:underline">Help page</a>.</p></div>` });

const notFound = layout({ path: "/404", title: "Page not found | ePost.pk", description: "Page not found.", body: `<div class="page"><h1>Page not found</h1><p class="lede">That page does not exist.</p><div class="cta-row"><a class="button btn-gold" href="/">Go to the homepage</a></div></div>` });

for (const [path, html] of pages) {
  const file = path === "/" ? "index.html" : join(path.slice(1), "index.html");
  mkdirSync(dirname(file) || ".", { recursive: true });
  writeFileSync(file, html);
}
writeFileSync("404.html", notFound);
console.log(`wrote ${pages.length + 1} pages`);
export const PAGES = [...pages.map(([p]) => p), "/404"];
