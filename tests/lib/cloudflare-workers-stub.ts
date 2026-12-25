// Vitest stand-in for the `cloudflare:workers` runtime module (Durable Objects themselves are covered by tests/account-api.mjs on a real local Worker).
export class DurableObject<E = unknown> { constructor(public ctx: unknown, public env: E) {} }
