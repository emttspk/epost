// Plan and usage of the signed-in customer. No payment is collected anywhere.
import { $, api, el, setStatus } from "./api.js";
import { allowanceText, periodOf, priceText } from "./plans.js";
import { FAIR_USE, planTable } from "./plan-table.js";

const me = await api("me");
if (!me.ok || !me.data.user) location.replace("/login/?next=/workspace/plan/");
else {
  const load = async () => {
    const r = await api("me/plan");
    if (!r.ok) { $("#planNow").textContent = "Your plan could not be loaded. Please reload the page."; return; }
    const { plan, usage, plans, upgrade, period } = r.data;
    $("#planNow").textContent = `${plan.name} · ${priceText(plan.price)}${plan.trial ? " · trial" : ""}${plan.expires ? ` · until ${plan.expires}` : ""}${plan.expired ? " · your paid plan has ended" : ""}`;
    const month = new Date(`${period ?? periodOf()}-01T00:00:00Z`).toLocaleDateString("en-PK", { month: "long", year: "numeric", timeZone: "UTC" });
    $("#usageMonth").textContent = `Used in ${month}. The counts start again on the 1st of each month (Pakistan time).`;
    const cards = [["Labels", usage.labels, plan.labelsMonth], ["Money Orders", usage.money, plan.moneyMonth], ["Tracked articles", usage.tracked, plan.trackedMonth], ["Complaints prepared", usage.complaints, plan.complaintsMonth]];
    $("#usageGrid").replaceChildren(...cards.map(([caption, used, limit]) => el("div", { className: "stat" }, el("b", { textContent: limit === 0 ? "Locked" : `${used.toLocaleString("en-PK")} / ${limit === null ? "no limit" : limit.toLocaleString("en-PK")}` }), el("span", { textContent: limit === 0 ? `${caption}: available on paid plans.` : `${caption} this month` }))));
    $("#batchNote").textContent = `Per print job: ${allowanceText(plan.labelsBatch)} labels, ${allowanceText(plan.moneyBatch)} Money Orders.`;
    $("#planTable").replaceChildren(planTable(plans, plan.id));
    $("#fairUse").textContent = FAIR_USE;
    const choose = $("#upgradePlan");
    choose.replaceChildren(...plans.filter((p) => p.price > 0).map((p) => el("option", { value: p.id, textContent: `${p.name} · ${priceText(p.price)}` })));
    if (upgrade) { choose.value = upgrade.plan; setStatus($("#upgradeMsg"), `You asked for the ${plans.find((p) => p.id === upgrade.plan)?.name ?? upgrade.plan} plan. The administrator will contact you.`, true); }
    $("#upgradeForm button").disabled = !choose.options.length;
  };
  $("#upgradeForm").addEventListener("submit", async (event) => {
    event.preventDefault();
    const r = await api("me/upgrade", "POST", { plan: $("#upgradePlan").value, note: $("#upgradeNote").value.trim() });
    setStatus($("#upgradeMsg"), r.ok ? r.data.message : r.data.error, r.ok);
  });
  await load();
}
