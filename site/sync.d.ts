export const KEYS: Record<"profiles" | "templates" | "lastMapping" | "shipments" | "labelPrefs", string>;
export function clearLocalAccountData(): void;
export function startSync(names: Array<"profiles" | "templates" | "lastMapping" | "shipments" | "labelPrefs">): Promise<{ id: string; email: string } | null>;
export function isAccountSynced(): boolean;
export function logActivity(type: string, count?: number): Promise<void>;
