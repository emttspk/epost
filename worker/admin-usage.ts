/// <reference types="@cloudflare/workers-types" />
// Administrator-only aggregate usage: the ONLY place besides the session-derived accessor in api.ts that addresses another customer's Account object.
// It can call usage() and nothing else, so it can return counts (never shipment, complaint or profile content).
import type { Account } from "./account";

export const usageFor = (namespace: DurableObjectNamespace<Account>, userId: string) => namespace.get(namespace.idFromName(userId)).usage();
