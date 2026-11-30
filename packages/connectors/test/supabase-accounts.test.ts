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
const jwt = (aal: string) => `h.${btoa(JSON.stringify({ aal })).replace(/=+$/, '')}.s`;
const OWNER = jwt('aal2'), OWNER_AAL1 = jwt('aal1'), STRANGER = jwt('aal2') + 'x';
const REF = 'a'.repeat(20);
// Supabase (Auth + REST + Management API) falso: cada token enxerga só os próprios projetos.
const fakeSupabase: typeof fetch = async (input, init) => {
  const url = String(input);
  const auth = new Headers(init?.headers).get('authorization');
  if (url.startsWith('https://auth.test/auth/v1/user')) return new Response('{}', { status: auth === `Bearer ${STRANGER}` ? 401 : 200 });
  if (url.startsWith('https://auth.test/rest/v1/memberships')) return new Response(JSON.stringify(auth === `Bearer ${OWNER}` || auth === `Bearer ${OWNER_AAL1}` ? [{ role: 'owner' }] : []));
  if (url.includes('/database/query')) return new Response(JSON.stringify([]));
  if (url.startsWith('https://api.github.com')) return new Response(JSON.stringify(url.endsWith('/user') ? { login: 'dono' } : { full_name: 'dono/repo', permissions: { push: true } }), { headers: { 'x-oauth-scopes': '' } });
  const data: Record<string, { orgs: unknown[]; projects: unknown[] }> = {
    [`Bearer ${TOK_A}`]: { orgs: [{ id: 'o1', name: 'Pessoal' }], projects: [{ id: REF, name: 'barberflow', region: 'sa-east-1', status: 'ACTIVE_HEALTHY', organization_id: 'o1' }, { id: 'refA2', name: 'old', region: 'sa-east-1', status: 'INACTIVE', organization_id: 'o1' }] },
    [`Bearer ${TOK_B}`]: { orgs: [{ id: 'o2', name: 'Cliente' }], projects: [] },
  };
  const d = data[auth ?? ''];
  if (!d) return new Response('{}', { status: 401 });
  return new Response(JSON.stringify(url.endsWith('/organizations') ? d.orgs : d.projects));
};
const env = (): Env & { VAULT: ReturnType<typeof memKV> } => ({ ENVIRONMENT: 'test', VAULT_KEY: KEY, SUPABASE_URL: 'https://auth.test', SUPABASE_PUBLISHABLE_KEY: 'pk', VAULT: memKV() });
const call = (e: Env, path: string, method = 'GET', b?: unknown, auth = OWNER) =>
  handle(new Request(`http://x${path}`, { method, headers: { authorization: `Bearer ${auth}` }, body: b ? JSON.stringify(b) : undefined }), e, fakeSupabase);

describe('Supabase multi-conta', () => {
  it('cofre cifra e exige o mesmo id (AAD)', async () => {
    const s = await seal('segredo', KEY, 'id1');
    expect(s).not.toContain('segredo');
    expect(await unseal(s, KEY, 'id1')).toBe('segredo');
    await expect(unseal(s, KEY, 'id2')).rejects.toThrow();
  });

  it('exige sessão válida, MFA (aal2) e papel de owner', async () => {
    expect((await call(env(), '/api/supabase/accounts', 'GET', undefined, STRANGER)).status).toBe(401);
    expect((await call(env(), '/api/supabase/accounts', 'GET', undefined, OWNER_AAL1)).status).toBe(403);
    expect((await call(env(), '/api/supabase/accounts', 'GET', undefined, jwt('aal2').replace('s', 't'))).status).toBe(403); // sessão ok, mas não é owner
    expect((await call(env(), '/api/supabase/accounts')).status).toBe(200);
    expect((await call(env(), '/api/connections', 'GET', undefined, OWNER_AAL1)).status).toBe(403);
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
    expect((await call(e, '/api/bindings', 'POST', { projectId: 'barberflow', accountId: a.id, projectRef: REF })).status).toBe(201);
    expect((await call(e, '/api/bindings', 'POST', { projectId: 'barberflow', accountId: b.id, projectRef: REF })).status).toBe(404);
  });

  it('revogação apaga o segredo e bloqueia uso', async () => {
    const e = env();
    const a = await (await call(e, '/api/supabase/accounts', 'POST', { label: 'Pessoal', token: TOK_A, projectLimit: 2 })).json() as SupabaseAccount;
    await call(e, `/api/supabase/accounts/${a.id}`, 'DELETE');
    expect((await call(e, `/api/supabase/accounts/${a.id}/projects`)).status).toBe(404);
    expect((await call(e, '/api/bindings', 'POST', { projectId: 'p', accountId: a.id, projectRef: REF })).status).toBe(409);
  });

  it('migrations: só em projeto da própria conta', async () => {
    const e = env();
    const a = await (await call(e, '/api/supabase/accounts', 'POST', { label: 'P', token: TOK_A, projectLimit: 2 })).json() as SupabaseAccount;
    expect((await call(e, `/api/supabase/accounts/${a.id}/migrations?ref=${'z'.repeat(20)}`)).status).toBe(404);
    expect((await call(e, `/api/supabase/accounts/${a.id}/migrations?ref=../x`)).status).toBe(400);
    expect((await call(e, `/api/supabase/accounts/${a.id}/migrations?ref=${REF}`)).status).toBe(200);
  });

  it('GitHub: valida, cifra no cofre e nunca devolve o token', async () => {
    const e = env();
    const tok = 'github_pat_' + 'x'.repeat(40);
    const r = await call(e, '/api/connections/github', 'POST', { label: 'GH', token: tok, repo: 'dono/repo' });
    expect(r.status).toBe(201);
    expect(await r.text()).not.toContain(tok);
    expect([...e.VAULT.store.values()].join()).not.toContain(tok);
    expect((await call(e, '/api/connections/github', 'POST', { token: 'curto' })).status).toBe(400);
  });

  it('sugere a conta com vaga', () => {
    const acc = (id: string, limit: number, count: number): SupabaseAccount => ({ id, label: id, authMethod: 'pat', projectLimit: limit, projectCount: count, organizations: [], status: 'active', lastCheckedAt: 0 });
    expect(pickAccountForNewProject([acc('cheia', 2, 2), acc('livre', 2, 0)], 'cheia')?.id).toBe('livre');
    expect(pickAccountForNewProject([acc('cheia', 2, 2)])).toBeNull();
  });
});
