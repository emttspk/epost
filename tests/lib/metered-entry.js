// EPOST-LAUNCH-001B: the real Worker and Durable Objects with a meter around them. LOCAL MEASUREMENT ONLY (tests/unit-cost.mjs); never deployed.
import worker, { Account as RealAccount, Directory as RealDirectory } from "../../worker/index";

const meter = { worker: 0, durable: 0, read: 0, written: 0, kv: 0 };
const sizes = new Map();
// A cursor belongs to the request that made it, so it is read to the end at once and counted there.
function metered(ctx) {
  const sql = ctx.storage.sql, exec = sql.exec.bind(sql), id = ctx.id.toString();
  Object.defineProperty(sql, "exec", { configurable: true, value: (...args) => {
    const cursor = exec(...args), rows = cursor.toArray();
    meter.read += cursor.rowsRead; meter.written += cursor.rowsWritten; sizes.set(id, sql.databaseSize);
    return { toArray: () => rows, one: () => { if (rows.length !== 1) throw new Error("Expected exactly one row, got " + rows.length); return rows[0]; }, [Symbol.iterator]: () => rows[Symbol.iterator](), rowsRead: cursor.rowsRead, rowsWritten: cursor.rowsWritten };
  } });
  return ctx;
}
export class Directory extends RealDirectory { constructor(ctx, env) { super(metered(ctx), env); } }
export class Account extends RealAccount { constructor(ctx, env) { super(metered(ctx), env); } }

const stub = (real) => new Proxy({}, { get: (_, name) => (name === "then" ? undefined : (...args) => { meter.durable++; return real[name](...args); }) });
const namespace = (real) => ({ idFromName: (n) => real.idFromName(n), idFromString: (s) => real.idFromString(s), newUniqueId: () => real.newUniqueId(), get: (id) => stub(real.get(id)), getByName: (n) => stub(real.get(real.idFromName(n))) });
const kv = (real) => Object.fromEntries(["get", "put", "delete", "list", "getWithMetadata"].map((op) => [op, (...args) => { meter.kv++; return real[op](...args); }]));

export default {
  async fetch(request, env, ctx) {
    if (new URL(request.url).pathname === "/api/_meter") {
      return Response.json({ ...meter, bytes: [...sizes.values()].reduce((n, s) => n + s, 0) });
    }
    meter.worker++;
    return worker.fetch(request, { ...env, DIRECTORY: namespace(env.DIRECTORY), ACCOUNT: namespace(env.ACCOUNT), EPOST_FORMS: env.EPOST_FORMS && kv(env.EPOST_FORMS) }, ctx);
  },
};
