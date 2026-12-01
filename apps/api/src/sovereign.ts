/**
 * Núcleo soberano ATÔMICO: estado do sistema + livro-razão encadeado (hash) dos eventos soberanos.
 * Roda dentro de um Durable Object (uma instância, execução serializada, transação de armazenamento) —
 * o KV não é transacional, por isso o estado NÃO mora mais nele. Sem o binding STATE, cai num armazenamento
 * KV "legado" (sem atomicidade) e o painel avisa.
 */
import type { SystemState } from '@uob/contracts';
import { canonical, redact, sha256 } from '@uob/security';

export interface Store {
  get<T>(k: string): Promise<T | undefined>;
  put(k: string, v: unknown): Promise<void>;
  del(k: string): Promise<void>;
  list<T>(prefix: string): Promise<T[]>;
  transaction<R>(fn: (s: Store) => Promise<R>): Promise<R>;
}
export interface SovRecord { state: SystemState; version: number; since: number; by: string; revokedBefore: number }
export interface LedgerEntry { seq: number; at: number; type: string; actor: string; data: Record<string, unknown>; prev: string; hash: string }
export const SEVERITY: Record<SystemState, number> = { ACTIVE: 0, PAUSED: 1, DISABLED: 2, EMERGENCY_LOCKDOWN: 3 };
const GENESIS = '0'.repeat(64);
const pad = (n: number) => String(n).padStart(9, '0');
const cap = (d: Record<string, unknown>): Record<string, unknown> => { const t = redact(JSON.stringify(d)); return t.length > 1500 ? { truncated: true, text: t.slice(0, 1500) } : (JSON.parse(t) as Record<string, unknown>); };

export const entryHash = (e: Omit<LedgerEntry, 'hash'>) => sha256(`${e.prev}|${e.seq}|${e.at}|${e.type}|${e.actor}|${canonical(e.data)}`);
export async function verifyLedger(entries: LedgerEntry[], prevHash: string, prevSeq: number): Promise<{ ok: boolean; broken?: number; head: { seq: number; hash: string } }> {
  let ph = prevHash, ps = prevSeq;
  for (const e of entries) {
    if (e.seq !== ps + 1 || e.prev !== ph || (await entryHash({ seq: e.seq, at: e.at, type: e.type, actor: e.actor, data: e.data, prev: e.prev })) !== e.hash) return { ok: false, broken: e.seq, head: { seq: ps, hash: ph } };
    ph = e.hash; ps = e.seq;
  }
  return { ok: true, head: { seq: ps, hash: ph } };
}

export class SovereignCore {
  constructor(public store: Store, private now: () => number = Date.now) {}
  async read(): Promise<SovRecord | null> { return (await this.store.get<SovRecord>('rec')) ?? null; }
  /** Semeia o estado a partir do KV legado, uma única vez. */
  async init(state: SystemState): Promise<SovRecord> {
    return this.store.transaction(async (s) => {
      const cur = await s.get<SovRecord>('rec'); if (cur) return cur;
      const rec: SovRecord = { state, version: 1, since: this.now(), by: 'init', revokedBefore: 0 };
      await s.put('rec', rec); await this.appendIn(s, 'init', 'system', { state }); return rec;
    });
  }
  private async appendIn(s: Store, type: string, actor: string, data: Record<string, unknown>): Promise<LedgerEntry> {
    const head = (await s.get<{ seq: number; hash: string }>('head')) ?? { seq: 0, hash: GENESIS };
    const base = { seq: head.seq + 1, at: this.now(), type, actor, data: cap(data), prev: head.hash };
    const e: LedgerEntry = { ...base, hash: await entryHash(base) };
    await s.put(`L:${pad(e.seq)}`, e); await s.put('head', { seq: e.seq, hash: e.hash });
    return e;
  }
  async append(type: string, actor: string, data: Record<string, unknown>) { return this.store.transaction((s) => this.appendIn(s, type, actor, data)); }
  /** Compare-and-swap: só grava se a versão ainda for a que o chamador leu. */
  async cas(expect: number, to: SystemState, actor: string, extra: Record<string, unknown> = {}): Promise<{ ok: true; rec: SovRecord } | { ok: false; conflict: true; rec: SovRecord }> {
    return this.store.transaction(async (s) => {
      const cur = await s.get<SovRecord>('rec'); if (!cur) throw new Error('estado não inicializado');
      if (cur.version !== expect) return { ok: false as const, conflict: true as const, rec: cur };
      return { ok: true as const, rec: await this.write(s, cur, to, actor, extra) };
    });
  }
  /** Só endurece (ex.: auditor independente, trava externa). Nunca reativa, nunca afrouxa. */
  async restrict(to: SystemState, actor: string, extra: Record<string, unknown> = {}): Promise<SovRecord> {
    return this.store.transaction(async (s) => {
      const cur = await s.get<SovRecord>('rec'); if (!cur) throw new Error('estado não inicializado');
      if (SEVERITY[to] <= SEVERITY[cur.state]) return cur;
      return this.write(s, cur, to, actor, extra);
    });
  }
  /** Só sobe o piso de revogação de sessões (usado ao trocar de armazenamento, para sessões já revogadas não voltarem a valer). */
  async revokeFloor(before: number, actor: string): Promise<SovRecord> {
    return this.store.transaction(async (s) => {
      const cur = await s.get<SovRecord>('rec'); if (!cur) throw new Error('estado não inicializado');
      if (!(before > cur.revokedBefore)) return cur;
      const rec: SovRecord = { ...cur, revokedBefore: before, version: cur.version + 1 }; await s.put('rec', rec); await this.appendIn(s, 'revoke.floor', actor, { before, version: rec.version }); return rec;
    });
  }
  private async write(s: Store, cur: SovRecord, to: SystemState, actor: string, extra: Record<string, unknown>): Promise<SovRecord> {
    const now = this.now();
    const rec: SovRecord = { state: to, version: cur.version + 1, since: now, by: actor, revokedBefore: SEVERITY[to] >= SEVERITY.DISABLED ? Math.floor(now / 1000) + 1 : cur.revokedBefore };
    await s.put('rec', rec); await this.appendIn(s, 'state', actor, { from: cur.state, to, version: rec.version, ...extra });
    return rec;
  }
  async ledger(from: number, limit = 200): Promise<{ entries: LedgerEntry[]; head: { seq: number; hash: string } }> {
    const head = (await this.store.get<{ seq: number; hash: string }>('head')) ?? { seq: 0, hash: GENESIS };
    const entries: LedgerEntry[] = [];
    for (let q = Math.max(1, from + 1); q <= head.seq && entries.length < limit; q++) { const e = await this.store.get<LedgerEntry>(`L:${pad(q)}`); if (e) entries.push(e); }
    return { entries, head };
  }
}

/** Armazenamento em memória/KV (testes e modo legado). */
export class MapStore implements Store {
  constructor(private m: Map<string, unknown> = new Map()) {}
  async get<T>(k: string) { const v = this.m.get(k); return v === undefined ? undefined : (structuredClone(v) as T); }
  async put(k: string, v: unknown) { this.m.set(k, structuredClone(v)); }
  async del(k: string) { this.m.delete(k); }
  async list<T>(prefix: string) { return [...this.m.entries()].filter(([k]) => k.startsWith(prefix)).map(([, v]) => structuredClone(v) as T); }
  private queue: Promise<unknown> = Promise.resolve();
  async transaction<R>(fn: (s: Store) => Promise<R>): Promise<R> { const run = this.queue.then(() => fn(this)); this.queue = run.catch(() => undefined); return run; }
}
export class KvStore implements Store {
  constructor(private kv: { get(k: string): Promise<string | null>; put(k: string, v: string): Promise<void>; delete(k: string): Promise<void>; list(o: { prefix: string }): Promise<{ keys: { name: string }[] }> }, private prefix = 'sov:') {}
  async del(k: string) { await this.kv.delete(this.prefix + k); }
  async list<T>(prefix: string) { const out: T[] = []; for (const { name } of (await this.kv.list({ prefix: this.prefix + prefix })).keys) { const v = await this.kv.get(name); if (v) out.push(JSON.parse(v) as T); } return out; }
  async get<T>(k: string) { const v = await this.kv.get(this.prefix + k); return v ? (JSON.parse(v) as T) : undefined; }
  async put(k: string, v: unknown) { await this.kv.put(this.prefix + k, JSON.stringify(v)); }
  async transaction<R>(fn: (s: Store) => Promise<R>): Promise<R> { return fn(this); } // sem atomicidade: modo legado
}

/** Durable Object: executa o núcleo com transação de armazenamento. */
type DoTxn = { get<T>(k: string): Promise<T | undefined>; put(k: string, v: unknown): Promise<void>; delete(k: string): Promise<boolean>; list<T>(o: { prefix: string }): Promise<Map<string, T>> };
export interface DurableState { storage: DoTxn & { transaction<R>(fn: (t: DoTxn) => Promise<R>): Promise<R> } }
export class SovereignDO {
  private core: SovereignCore;
  constructor(private state: DurableState) {
    const st = state.storage;
    const mk = (t: DoTxn): Store => ({ get: (k) => t.get(k), put: (k, v) => t.put(k, v), del: async (k) => { await t.delete(k); }, list: async <T,>(p: string) => [...(await t.list<T>({ prefix: p })).values()], transaction: (fn) => fn(mk(t)) });
    this.core = new SovereignCore({ get: (k) => st.get(k), put: (k, v) => st.put(k, v), del: async (k) => { await st.delete(k); }, list: async <T,>(p: string) => [...(await st.list<T>({ prefix: p })).values()], transaction: (fn) => st.transaction((t) => fn(mk(t))) });
  }
  async fetch(req: Request): Promise<Response> { return new Response(JSON.stringify((await dispatch(this.core, (await req.json()) as SovOp)) ?? null)); }
}
export type SovOp =
  | { op: 'read' } | { op: 'init'; state: SystemState } | { op: 'cas'; expect: number; to: SystemState; actor: string; extra?: Record<string, unknown> }
  | { op: 'restrict'; to: SystemState; actor: string; extra?: Record<string, unknown> } | { op: 'append'; type: string; actor: string; data: Record<string, unknown> }
  | { op: 'ledger'; from: number; limit?: number } | { op: 'revoke.floor'; before: number; actor: string }
  | { op: 'once.put'; k: string; v: unknown; exp: number } | { op: 'once.take'; k: string; now: number } | { op: 'once.peek'; k: string; now: number }
  | { op: 'lea'; fn: keyof LeaRegistry; args: unknown[] };
export async function dispatch(core: SovereignCore, o: SovOp): Promise<unknown> {
  switch (o.op) {
    case 'read': return core.read(); case 'init': return core.init(o.state);
    case 'cas': return core.cas(o.expect, o.to, o.actor, o.extra); case 'restrict': return core.restrict(o.to, o.actor, o.extra);
    case 'revoke.floor': return core.revokeFloor(o.before, o.actor); case 'append': return core.append(o.type, o.actor, o.data); case 'ledger': return core.ledger(o.from, o.limit);
    case 'once.put': await core.store.put(`O:${o.k}`, { v: o.v, exp: o.exp }); return true;
    case 'once.take': return core.store.transaction(async (s) => { const r = await s.get<{ v: unknown; exp: number }>(`O:${o.k}`); if (!r) return null; await s.del(`O:${o.k}`); return r.exp >= o.now ? r.v : null; });
    case 'once.peek': { const r = await core.store.get<{ v: unknown; exp: number }>(`O:${o.k}`); return r && r.exp >= o.now ? r.v : null; }
    case 'lea': { const reg = new LeaRegistry(core.store) as unknown as Record<string, (...a: unknown[]) => Promise<unknown>>; if (!LEA_FNS.includes(o.fn)) throw new Error('fn inválida'); return reg[o.fn]!(...o.args); }
  }
}

/* ───────── Registro do LEA (dispositivos e fila de jobs) — dentro do mesmo Durable Object: entrega exatamente-uma-vez e sem estourar a cota do KV ───────── */
export interface LeaDeviceRec { id: string; label: string; roots: string[]; tokenHash: string; createdAt: number; lastSeen: number; paused: boolean; revoked: boolean; machine?: string }
export interface LeaJobRec { id: string; device: string; job: unknown; cls: string; status: 'queued' | 'running' | 'done' | 'failed' | 'expired'; createdAt: number; startedAt?: number; finishedAt?: number; exit?: number; out?: string; ms?: number }
export const LEA_FNS = ['deviceCreate', 'auth', 'devices', 'setDevice', 'heartbeat', 'enqueue', 'next', 'result', 'job'] as const;
export class LeaRegistry {
  constructor(private store: Store) {}
  async deviceCreate(d: LeaDeviceRec): Promise<void> { await this.store.transaction(async (s) => { await s.put(`LD:${d.id}`, d); await s.put(`LT:${d.tokenHash}`, d.id); }); }
  async auth(tokenHash: string): Promise<LeaDeviceRec | null> { const id = await this.store.get<string>(`LT:${tokenHash}`); if (!id) return null; const d = await this.store.get<LeaDeviceRec>(`LD:${id}`); return d && !d.revoked ? d : null; }
  async devices(): Promise<Omit<LeaDeviceRec, 'tokenHash'>[]> { return (await this.store.list<LeaDeviceRec>('LD:')).map(({ tokenHash: _t, ...d }) => d); }
  async setDevice(id: string, patch: { paused?: boolean; roots?: string[]; revoked?: boolean }): Promise<boolean> {
    return this.store.transaction(async (s) => { const d = await s.get<LeaDeviceRec>(`LD:${id}`); if (!d) return false; const n = { ...d, ...patch }; await s.put(`LD:${id}`, n); if (patch.revoked) await s.del(`LT:${d.tokenHash}`); return true; });
  }
  async heartbeat(id: string, now: number): Promise<void> { const d = await this.store.get<LeaDeviceRec>(`LD:${id}`); if (d && now - d.lastSeen > 20_000) await this.store.put(`LD:${id}`, { ...d, lastSeen: now }); }
  async enqueue(rec: LeaJobRec): Promise<LeaJobRec> { return this.store.transaction(async (s) => { const ex = await s.get<LeaJobRec>(`LJ:${rec.id}`); if (ex) return ex; await s.put(`LJ:${rec.id}`, rec); const idx = (await s.get<string[]>(`LQ:${rec.device}`)) ?? []; await s.put(`LQ:${rec.device}`, [...idx.slice(-49), rec.id]); return rec; }); }
  /** Entrega o próximo job UMA única vez (transação): queued → running. */
  async next(device: string, now: number): Promise<LeaJobRec | null> {
    return this.store.transaction(async (s) => {
      const idx = (await s.get<string[]>(`LQ:${device}`)) ?? []; const keep: string[] = []; let out: LeaJobRec | null = null;
      for (const id of idx) {
        const r = await s.get<LeaJobRec>(`LJ:${id}`); if (!r) continue;
        if (r.status === 'queued' && now - r.createdAt > 15 * 60_000) { await s.put(`LJ:${id}`, { ...r, status: 'expired', finishedAt: now }); continue; }
        if (r.status === 'queued' && !out) { out = { ...r, status: 'running', startedAt: now }; await s.put(`LJ:${id}`, out); keep.push(id); continue; }
        if (r.status === 'queued' || r.status === 'running') keep.push(id);
      }
      await s.put(`LQ:${device}`, keep); return out;
    });
  }
  async result(id: string, device: string, patch: { exit: number; out: string; ms: number }, now: number): Promise<boolean> {
    return this.store.transaction(async (s) => { const r = await s.get<LeaJobRec>(`LJ:${id}`); if (!r || r.device !== device || r.status !== 'running') return false; await s.put(`LJ:${id}`, { ...r, ...patch, status: patch.exit === 0 ? 'done' : 'failed', finishedAt: now }); return true; });
  }
  async job(id: string): Promise<LeaJobRec | null> { return (await this.store.get<LeaJobRec>(`LJ:${id}`)) ?? null; }
}

/* ───────── Armazenamento reserva: Postgres (Supabase) com transação otimista ─────────
   Cada commit só vale se a "geração" global não mudou desde a primeira leitura (serializável).
   `call` fala com public.sov_rpc; quem o fornece injeta a chave de acesso (nunca passa por aqui). */
export type PgCall = (op: 'ping' | 'get' | 'list' | 'commit', args: Record<string, unknown>) => Promise<Record<string, unknown>>;
class Retry extends Error {}
export class PgStore implements Store {
  constructor(private call: PgCall, private maxTries = 8) {}
  async get<T>(k: string): Promise<T | undefined> { const r = await this.call('get', { k }); return r.v == null ? undefined : (r.v as T); }
  async list<T>(prefix: string): Promise<T[]> { const r = await this.call('list', { prefix }); return ((r.rows as { k: string; v: T }[]) ?? []).map((x) => x.v); }
  async put(k: string, v: unknown): Promise<void> { await this.transaction(async (s) => s.put(k, v)); }
  async del(k: string): Promise<void> { await this.transaction(async (s) => s.del(k)); }
  async transaction<R>(fn: (s: Store) => Promise<R>): Promise<R> {
    for (let i = 0; i < this.maxTries; i++) {
      let gen: number | null = null; const w = new Map<string, { del: boolean; v?: unknown }>();
      const seen = (r: Record<string, unknown>) => { const g = Number(r.gen); if (gen === null) gen = g; else if (gen !== g) throw new Retry(); };
      const tx: Store = {
        get: async <T,>(k: string) => { if (w.has(k)) { const x = w.get(k)!; return x.del ? undefined : (structuredClone(x.v) as T); } const r = await this.call('get', { k }); seen(r); return r.v == null ? undefined : (r.v as T); },
        list: async <T,>(prefix: string) => {
          const r = await this.call('list', { prefix }); seen(r);
          const m = new Map<string, T>(((r.rows as { k: string; v: T }[]) ?? []).map((x) => [x.k, x.v]));
          for (const [k, x] of w) if (k.startsWith(prefix)) { if (x.del) m.delete(k); else m.set(k, structuredClone(x.v) as T); }
          return [...m.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, v]) => v);
        },
        put: async (k, v) => { w.set(k, { del: false, v: structuredClone(v) }); },
        del: async (k) => { w.set(k, { del: true }); },
        transaction: (f) => f(tx),
      };
      try {
        const out = await fn(tx);
        if (!w.size) return out;
        if (gen === null) gen = Number((await this.call('ping', {})).gen);
        const r = await this.call('commit', { gen, writes: [...w.entries()].map(([k, x]) => (x.del ? { k, del: true } : { k, v: x.v })) });
        if (r.ok === true) return out;
      } catch (e) { if (!(e instanceof Retry)) throw e; }
      await new Promise((res) => setTimeout(res, 15 + Math.random() * 60 * (i + 1)));
    }
    throw new Error('conflito de transação persistente no armazenamento reserva');
  }
}
