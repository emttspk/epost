// Loose declarations so the TypeScript workspace modules can use the same small client as the plain-JavaScript pages.
export function api(path: string, method?: string, body?: unknown): Promise<{ ok: boolean; status: number; data: any }>;
export function $<T extends Element = HTMLElement>(selector: string, root?: ParentNode): T;
export function el(tag: string, props?: Record<string, unknown>, ...kids: Array<Node | string>): any;
export function money(n: number): string;
export const NEXT_PATHS: string[]; export function safeNext(value: string | null | undefined): string; export function setStatus(node: Element, message: string, ok?: boolean): void;
