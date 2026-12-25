// Complaint preparation: builds a draft from what the customer types, entirely in the browser. Nothing is submitted by ePost.pk.
const form = document.querySelector("#complaintForm");
const output = document.querySelector("#draftText");
const result = document.querySelector("#draftResult");
const KINDS = { delay: "Delay in delivery", nodelivery: "Parcel marked delivered but not received", payment: "Payment or money order not received", damaged: "Damaged or opened parcel", conduct: "Counter or delivery staff conduct", other: "Other" };
form?.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!form.reportValidity()) return;
  const d = Object.fromEntries(new FormData(form).entries());
  const lines = [
    "Complaint draft (prepared by the customer; review before submitting)",
    `Type: ${KINDS[d.kind] ?? KINDS.other}`,
    `Article number: ${d.article}`,
    d.booked ? `Booking date: ${d.booked}` : "",
    d.office ? `Booking post office: ${d.office}` : "",
    d.previous ? `Earlier complaint reference: ${d.previous}` : "",
    "",
    String(d.details).trim(),
  ].filter((line, index, all) => line !== "" || all[index - 1] !== "");
  output.value = lines.join("\n");
  result.hidden = false;
  output.focus();
});
document.querySelector("#copyDraft")?.addEventListener("click", async () => {
  const status = document.querySelector("#copyStatus");
  try { await navigator.clipboard.writeText(output.value); status.textContent = "Copied. Paste it into the official complaint form."; } catch { output.select(); status.textContent = "Select the text and copy it manually."; }
});
