import { describe, expect, it } from 'vitest';
import { handle, type Env, type KV } from '../../../apps/api/src/index';
import { pickAccountForNewProject, sealBox, openSealed } from '../src/index';
import nacl from 'tweetnacl';
import { seal, unseal } from '@uob/security';
import type { SupabaseAccount } from '@uob/contracts';

const memKV = (): KV & { store: Map<string, string> } => {
  const store = new Map<string, string>();
  return { store, get: async (k) => store.get(k) ?? null, put: async (k, v) => void store.set(k, v), delete: async (k) => void store.delete(k),
    list: async ({ prefix }) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }) };
};
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(7)));
const TOK_A = 'sbp_' + 'a'.repeat(40), TOK_B = 'sbp_' + 'b'.repeat(40), TOK_C = 'sbp_' + 'c'.repeat(40), TOK_D = 'sbp_' + 'd'.repeat(40);
const jwt = (aal: string) => `h.${btoa(JSON.stringify({ aal })).replace(/=+$/, '')}.s`;
const OWNER = jwt('aal2'), OWNER_AAL1 = jwt('aal1'), STRANGER = jwt('aal2') + 'x';
const REF = 'a'.repeat(20);
const AUDITS: { p_action: string; p_resource: string; p_result: string; p_org: string }[] = [];
const GHKEY = nacl.box.keyPair(); const PUTS: string[] = []; const AUTHPATCH: { site_url: string; uri_allow_list: string }[] = [];
// Supabase (Auth + REST + Management API) falso: cada token enxerga só os próprios projetos.
const fakeSupabase: typeof fetch = async (input, init) => {
  const url = String(input);
  const auth = new Headers(init?.headers).get('authorization');
  if (url.startsWith('https://auth.test/auth/v1/user')) return new Response('{}', { status: auth === `Bearer ${STRANGER}` ? 401 : 200 });
  if (url.startsWith('https://auth.test/rest/v1/memberships')) return new Response(JSON.stringify(auth === `Bearer ${OWNER}` || auth === `Bearer ${OWNER_AAL1}` ? [{ role: 'owner', org_id: 'org1' }] : []));
  if (url.includes('/rpc/audit_append')) { AUDITS.push(JSON.parse(String(init?.body))); return new Response('1'); }
  if (url.includes('/database/query')) return new Response(JSON.stringify([]));
  if (url.includes('/user/repos')) return new Response(JSON.stringify([{ full_name: 'dono/repo', permissions: { push: true } }, { full_name: 'dono/outro', permissions: { push: false } }]));
  if (url.includes('/actions/secrets/public-key')) return new Response(JSON.stringify({ key: btoa(String.fromCharCode(...GHKEY.publicKey)), key_id: 'k1' }));
  if (url.includes('/actions/secrets/') && init?.method === 'PUT') { PUTS.push(JSON.parse(String(init.body)).encrypted_value); return new Response(null, { status: 201 }); }
  if (url.includes('/dispatches')) return new Response(null, { status: 204 });
  if (url.includes('/workflows/deploy.yml/runs')) return new Response(JSON.stringify({ workflow_runs: [{ status: 'completed', conclusion: 'success', created_at: new Date().toISOString(), html_url: 'https://gh/run' }] }));
  if (url.endsWith('/user/tokens/verify')) return new Response(JSON.stringify(auth?.includes('ACCT') ? { success: false, result: null } : { success: true, result: { status: 'active' } }), { status: auth?.includes('ACCT') ? 401 : 200 });
  if (url.endsWith('/accounts/acc1/tokens/verify')) return new Response(JSON.stringify({ success: true, result: { status: 'active' } }));
  if (url.endsWith('/v4/accounts')) return new Response(JSON.stringify({ success: true, result: [{ id: 'acc1', name: 'x' }] }));
  if (url.endsWith('/workers/subdomain')) return new Response(JSON.stringify({ success: true, result: { subdomain: 'meu' } }));
  if (url.includes('/config/auth')) { if (init?.method === 'PATCH') AUTHPATCH.push(JSON.parse(String(init.body))); return new Response(JSON.stringify({ uri_allow_list: 'https://antigo.com' })); }
  if (url.startsWith('https://api.github.com')) return new Response(JSON.stringify(url.endsWith('/user') ? { login: 'dono' } : { full_name: 'dono/repo', permissions: { push: true } }), { headers: { 'x-oauth-scopes': '' } });
  const data: Record<string, { orgs: unknown[]; projects: unknown[] }> = {
    [`Bearer ${TOK_A}`]: { orgs: [{ id: 'o1', name: 'Pessoal' }], projects: [{ id: REF, name: 'barberflow', region: 'sa-east-1', status: 'ACTIVE_HEALTHY', organization_id: 'o1' }, { id: 'auth', name: 'login', region: 'sa-east-1', status: 'INACTIVE', organization_id: 'o1' }, { id: 'refA2', name: 'old', region: 'sa-east-1', status: 'INACTIVE', organization_id: 'o1' }] },
    [`Bearer ${TOK_B}`]: { orgs: [{ id: 'o2', name: 'Cliente' }], projects: [] },
  };
  const miss = (p: string) => new Response(JSON.stringify({ message: `Missing required permission(s): ${p}`, error: { missing_permissions: [p] } }), { status: 403 });
  if (auth === `Bearer ${TOK_C}`) return url.endsWith('/organizations') ? miss('organizations_read') : new Response(JSON.stringify([]));
  if (auth === `Bearer ${TOK_D}`) return url.endsWith('/projects') ? miss('projects_read') : new Response('[]');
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
    expect([...e.VAULT.store.keys()].filter((k) => !k.startsWith('config:ownerorg') && !k.startsWith('idx:') && !k.startsWith('sov:'))).toEqual([]); // nada guardado (o estado soberano legado não conta)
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

  it('secret do GitHub: caixa selada abre com a chave privada e não vaza o valor', () => {
    const sealed = sealBox('cf-token-123', btoa(String.fromCharCode(...GHKEY.publicKey)));
    expect(sealed).not.toContain('cf-token');
    expect(openSealed(sealed, GHKEY.publicKey, GHKEY.secretKey)).toBe('cf-token-123');
    expect(openSealed(sealed, GHKEY.publicKey, nacl.box.keyPair().secretKey)).toBeNull();
  });

  it('publicar: recusa repositório que não seja o do próprio bot (apps são publicados pelo chat do app)', async () => {
    const e = { ...env(), SELF_REPO: 'dono/bot' };
    await call(e, '/api/connections/github', 'POST', { token: 'github_pat_' + 'x'.repeat(40), repo: 'dono/bot' });
    await call(e, '/api/connections/cloudflare', 'POST', { token: 'cf' + 'y'.repeat(38) });
    const r = await call(e, '/api/publish/start', 'POST', { repo: 'dono/teste-ops-bot-1' });
    expect(r.status).toBe(400);
    expect(JSON.stringify(await r.json())).toContain('próprio bot');
  });

  it('publicar: grava secrets, dispara deploy, acompanha e libera o login no Supabase', async () => {
    const e = env();
    await call(e, '/api/supabase/accounts', 'POST', { label: 'P', token: TOK_A, projectLimit: 2 });
    expect((await call(e, '/api/publish/start', 'POST')).status).toBe(409); // sem GitHub/Cloudflare
    await call(e, '/api/connections/github', 'POST', { token: 'github_pat_' + 'x'.repeat(40), repo: 'dono/repo' });
    await call(e, '/api/connections/cloudflare', 'POST', { token: 'cf' + 'y'.repeat(38) });
    PUTS.length = 0;
    const st = await (await call(e, '/api/publish/start', 'POST')).json() as { started: boolean; since: number };
    expect(st.started).toBe(true);
    expect(PUTS).toHaveLength(2);
    expect(PUTS.join()).not.toContain('yyyy');
    const run = await (await call(e, `/api/publish/status?since=${st.since}`)).json() as { status: string; conclusion: string };
    expect(run).toMatchObject({ status: 'completed', conclusion: 'success' });
    const f = await (await call(e, '/api/publish/finish', 'POST')).json() as { url: string };
    expect(f.url).toBe('https://ops-bot.meu.workers.dev');
    expect(AUTHPATCH[0]!.site_url).toBe(f.url);
    expect(AUTHPATCH[0]!.uri_allow_list).toContain('https://antigo.com'); // preserva o que já existia
    expect((await call(e, '/api/publish/start', 'POST', undefined, OWNER_AAL1)).status).toBe(403);
  });

  it('várias contas: lista alvos e publica na conta/repositório escolhidos', async () => {
    const e = env();
    await call(e, '/api/supabase/accounts', 'POST', { label: 'P', token: TOK_A, projectLimit: 2 });
    const g1 = await (await call(e, '/api/connections/github', 'POST', { label: 'GH1', token: 'github_pat_' + 'a'.repeat(40) })).json() as { id: string };
    const g2 = await (await call(e, '/api/connections/github', 'POST', { label: 'GH2', token: 'github_pat_' + 'b'.repeat(40) })).json() as { id: string };
    const c1 = await (await call(e, '/api/connections/cloudflare', 'POST', { label: 'CF1', token: 'cf' + 'c'.repeat(38) })).json() as { id: string };
    expect(((await (await call(e, `/api/connections/${g2.id}/targets`)).json()) as { repos: { name: string }[] }).repos.map((r) => r.name)).toContain('dono/repo');
    expect(((await (await call(e, `/api/connections/${c1.id}/targets`)).json()) as { accounts: { id: string }[] }).accounts[0]!.id).toBe('acc1');
    expect((await call(e, '/api/publish/start', 'POST', { githubId: g1.id, repo: 'dono/repo', cloudflareId: c1.id, cloudflareAccountId: 'outra' })).status).toBe(404);
    expect((await call(e, '/api/publish/start', 'POST', { githubId: g2.id, repo: '../x', cloudflareId: c1.id })).status).toBe(400);
    expect((await call(e, '/api/publish/start', 'POST', { githubId: g2.id, repo: 'dono/repo', cloudflareId: c1.id, cloudflareAccountId: 'acc1' })).status).toBe(200);
    expect((await call(e, '/api/publish/start', 'POST', { githubId: 'inexistente', repo: 'dono/repo' })).status).toBe(409);
  });

  it('audita no banco ações sensíveis e falhas, sem vazar token', async () => {
    const e = env(); AUDITS.length = 0;
    await call(e, '/api/supabase/accounts', 'POST', { label: 'P', token: TOK_A, projectLimit: 2 });
    await call(e, '/api/connections/github', 'POST', { token: 'curto' }); // falha
    await call(e, '/api/supabase/accounts'); // leitura não audita
    expect(AUDITS.map((a) => a.p_action)).toEqual(['supabase.account.add', 'api.falha:POST /api/connections/github']);
    expect(AUDITS.every((a) => a.p_org === 'org1')).toBe(true);
    expect(JSON.stringify(AUDITS)).not.toContain('sbp_');
    expect(AUDITS[1]!.p_result).toBe('error');
  });

  it('token sem organizations_read funciona; sem projects_read diz exatamente o que falta', async () => {
    const e = env();
    const ok = await call(e, '/api/supabase/accounts', 'POST', { label: 'C', token: `"${TOK_C}" `, projectLimit: 2 });
    expect(ok.status).toBe(201);
    expect(((await ok.json()) as SupabaseAccount).organizations).toEqual([]);
    const bad = await call(e, '/api/supabase/accounts', 'POST', { label: 'D', token: TOK_D, projectLimit: 2 });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: string }).error).toContain('projects_read');
  });

  it('aceita token de CONTA da Cloudflare', async () => {
    const r = await call(env(), '/api/connections/cloudflare', 'POST', { label: 'CF', token: 'ACCT' + 'z'.repeat(36) });
    expect(r.status).toBe(201);
    expect(((await r.json()) as { details: string[] }).details[0]).toContain('conta');
  });

  it('sugere a conta com vaga', () => {
    const acc = (id: string, limit: number, count: number): SupabaseAccount => ({ id, label: id, authMethod: 'pat', projectLimit: limit, projectCount: count, organizations: [], status: 'active', lastCheckedAt: 0 });
    expect(pickAccountForNewProject([acc('cheia', 2, 2), acc('livre', 2, 0)], 'cheia')?.id).toBe('livre');
    expect(pickAccountForNewProject([acc('cheia', 2, 2)])).toBeNull();
  });
});
