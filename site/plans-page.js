// Public plan comparison.
import { $, api } from "./api.js";
import { planTable } from "./plan-table.js";

const r = await api("plans");
$("#planTable").replaceChildren(r.ok ? planTable(r.data.plans) : "The plan list could not be loaded. Please try again.");
