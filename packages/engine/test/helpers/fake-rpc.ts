import type { PgCall } from '../../../../apps/api/src/sovereign';

/** Emulação fiel do contrato de public.sov_rpc (o teste em Postgres real valida o SQL contra o mesmo contrato). */
export function fakeRpc() {
  const kv = new Map<string, unknown>(); let gen = 0; let latency = 0;
  const call: PgCall = async (op, a) => {
    if (latency) await new Promise((r) => setTimeout(r, Math.random() * latency));
    if (op === 'ping') return { gen };
    if (op === 'get') return { gen, v: kv.get(a.k as string) ?? null };
    if (op === 'list') return { gen, rows: [...kv.entries()].filter(([k]) => k.startsWith(a.prefix as string)).sort(([x], [y]) => (x < y ? -1 : 1)).map(([k, v]) => ({ k, v })) };
    if (a.gen !== gen) return { ok: false, gen };
    for (const w of a.writes as { k: string; v?: unknown; del?: boolean }[]) w.del ? kv.delete(w.k) : kv.set(w.k, JSON.parse(JSON.stringify(w.v)));
    gen++; return { ok: true, gen };
  };
  return { call, kv, setLatency: (n: number) => { latency = n; } };
}

