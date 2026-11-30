import { describe, expect, it } from 'vitest';
import { handle, type Env, type KV } from '../../../apps/api/src/index';
import { pickAccountForNewProject } from '../src/index';
import { seal, unseal } from '@uob/security';
import type { SupabaseAccount } from '@uob/contracts';

const memKV = (): KV & { store: Map<string, string> } => {
  const store = new Map<string, string>();
  return { store, get: async (k) => store.get(k) ?? null, put: async (k, v) => void store.set(k, v), delete: async (k) => void store.delete(k),
    list: async ({ prefix }) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }) };
};
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const TOK_A = 'sbp_' + 'a'.repeat(40), TOK_B = 'sbp_' + 'b'.repeat(40);
// Supabase Management API falsa: cada token enxerga só os próprios projetos.
const fakeSupabase: typeof fetch = async (input, init) => {
  const auth = new Headers(init?.headers).get('authorization');
  const data: Record<string, { orgs: unknown[]; projects: unknown[] }> = {
    [`Bearer ${TOK_A}`]: { orgs: [{ id: 'o1', name: 'Pessoal' }], projects: [{ id: 'refA1', name: 'barberflow', region: 'sa-east-1', status: 'ACTIVE_HEALTHY', organization_id: 'o1' }, { id: 'refA2', name: 'old', region: 'sa-east-1', status: 'INACTIVE', organization_id: 'o1' }] },
    [`Bearer ${TOK_B}`]: { orgs: [{ id: 'o2', name: 'Cliente' }], projects: [] },
  };
  const d = data[auth ?? ''];
  if (!d) return new Response('{}', { status: 401 });
  return new Response(JSON.stringify(String(input).endsWith('/organizations') ? d.orgs : d.projects));
};
const env = (): Env & { VAULT: ReturnType<typeof memKV> } => ({ ENVIRONMENT: 'test', VAULT_KEY: KEY, OWNER_DEV_TOKEN: 'owner-secret', VAULT: memKV() });
const call = (e: Env, path: string, method = 'GET', b?: unknown, auth = 'owner-secret') =>
  handle(new Request(`http://x${path}`, { method, headers: { authorization: `Bearer ${auth}` }, body: b ? JSON.stringify(b) : undefined }), e, fakeSupabase);

describe('Supabase multi-conta', () => {
  it('cofre cifra e exige o mesmo id (AAD)', async () => {
    const s = await seal('segredo', KEY, 'id1');
    expect(s).not.toContain('segredo');
    expect(await unseal(s, KEY, 'id1')).toBe('segredo');
    await expect(unseal(s, KEY, 'id2')).rejects.toThrow();
  });

  it('sem proprietário: 401', async () => {
    expect((await call(env(), '/api/supabase/accounts', 'GET', undefined, 'errado')).status).toBe(401);
  });

  it('adiciona duas contas, conta só projetos ativos e nunca devolve o token', async () => {
    const e = env();
    const a = await (await call(e, '/api/supabase/accounts', 'POST', { label: 'Pessoal', token: TOK_A, projectLimit: 2 })).json() as SupabaseAccount;
    await call(e, '/api/supabase/accounts', 'POST', { label: 'Cliente', token: TOK_B, projectLimit: 2 });
    expect(a.projectCount).toBe(1);
    const listText = await (await call(e, '/api/supabase/accounts')).text();
    expect(JSON.parse(listText)).toHaveLength(2);
    expect(listText).not.toContain('sbp_');
    expect([...e.VAULT.store.values()].join()).not.toContain('sbp_'); // nem no armazenamento
  });

  it('token inválido é rejeitado antes de guardar', async () => {
    const e = env();
    expect((await call(e, '/api/supabase/accounts', 'POST', { label: 'x', token: 'sbp_' + 'z'.repeat(40), projectLimit: 2 })).status).toBe(400);
    expect(e.VAULT.store.size).toBe(0);
  });

  it('vincula projeto à conta correta e recusa ref de outra conta', async () => {
    const e = env();
    const a = await (await call(e, '/api/supabase/accounts', 'POST', { label: 'Pessoal', token: TOK_A, projectLimit: 2 })).json() as SupabaseAccount;
    const b = await (await call(e, '/api/supabase/accounts', 'POST', { label: 'Cliente', token: TOK_B, projectLimit: 2 })).json() as SupabaseAccount;
    expect((await call(e, '/api/bindings', 'POST', { projectId: 'barberflow', accountId: a.id, projectRef: 'refA1' })).status).toBe(201);
    expect((await call(e, '/api/bindings', 'POST', { projectId: 'barberflow', accountId: b.id, projectRef: 'refA1' })).status).toBe(404);
  });

  it('revogação apaga o segredo e bloqueia uso', async () => {
    const e = env();
    const a = await (await call(e, '/api/supabase/accounts', 'POST', { label: 'Pessoal', token: TOK_A, projectLimit: 2 })).json() as SupabaseAccount;
    await call(e, `/api/supabase/accounts/${a.id}`, 'DELETE');
    expect((await call(e, `/api/supabase/accounts/${a.id}/projects`)).status).toBe(404);
    expect((await call(e, '/api/bindings', 'POST', { projectId: 'p', accountId: a.id, projectRef: 'refA1' })).status).toBe(409);
  });

  it('sugere a conta com vaga', () => {
    const acc = (id: string, limit: number, count: number): SupabaseAccount => ({ id, label: id, authMethod: 'pat', projectLimit: limit, projectCount: count, organizations: [], status: 'active', lastCheckedAt: 0 });
    expect(pickAccountForNewProject([acc('cheia', 2, 2), acc('livre', 2, 0)], 'cheia')?.id).toBe('livre');
    expect(pickAccountForNewProject([acc('cheia', 2, 2)])).toBeNull();
  });
});
