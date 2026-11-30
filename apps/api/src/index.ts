import type { AutonomyMode, Operation, PolicyRule, ProjectBinding, ProviderConnection, SupabaseAccount } from '@uob/contracts';
import { evaluate, redact, seal, unseal, validateCommand } from '@uob/security';
import { MIGRATIONS, SupabaseManagement, apply, cloudflareAccounts, dispatchWorkflow, safeOrganizations, isSupabasePat, latestRun, migrationStatus, pickAccountForNewProject, putGithubSecret, setSupabaseAuthUrl, verifyCloudflare, verifyGithub, workersUrl } from '@uob/connectors';

export interface KV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  list(opts: { prefix: string }): Promise<{ keys: { name: string }[] }>;
}
export interface Env {
  ENVIRONMENT: string;
  CONSTITUTION_HASH?: string;
  VAULT_KEY?: string;               // secret: 32 bytes base64 — cifra os tokens
  SUPABASE_URL?: string;            // público: projeto Supabase do próprio OPS Bot (Auth)
  SUPABASE_PUBLISHABLE_KEY?: string; // público
  VAULT: KV;
}

const MAX_BODY = 32_000;
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type,authorization', 'access-control-allow-methods': 'GET,POST,DELETE' };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'x-content-type-options': 'nosniff', ...CORS } });
class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

async function body<T>(req: Request): Promise<T> {
  const text = await req.text();
  if (text.length > MAX_BODY) throw new HttpError(413, 'payload grande demais');
  return (text ? JSON.parse(text) : {}) as T;
}
function jwtPayload(t: string): Record<string, unknown> {
  try { return JSON.parse(atob((t.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/'))) as Record<string, unknown>; } catch { return {}; }
}

interface Ctx { token: string; orgId: string | null }
/** Proprietário = sessão Supabase válida, com MFA (aal2) e papel owner (confirmado sob RLS com o próprio token). */
async function requireOwner(req: Request, env: Env, fetcher: typeof fetch): Promise<Ctx> {
  if (!env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) throw new HttpError(503, 'API sem SUPABASE_URL/SUPABASE_PUBLISHABLE_KEY.');
  const tok = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  if (!tok) throw new HttpError(401, 'Faça login no painel.');
  const h = { authorization: `Bearer ${tok}`, apikey: env.SUPABASE_PUBLISHABLE_KEY };
  const u = await fetcher(`${env.SUPABASE_URL}/auth/v1/user`, { headers: h }); // valida assinatura e expiração
  if (!u.ok) throw new HttpError(401, 'Sessão inválida ou expirada.');
  if (jwtPayload(tok).aal !== 'aal2') throw new HttpError(403, 'MFA (aal2) obrigatório.');
  const m = await fetcher(`${env.SUPABASE_URL}/rest/v1/memberships?select=org_id,role&role=eq.owner&limit=1`, { headers: h });
  const rows = m.ok ? ((await m.json()) as { org_id?: string }[]) : [];
  if (!rows.length) throw new HttpError(403, 'Somente o proprietário.');
  return { token: tok, orgId: rows[0]!.org_id ?? null };
}
/** Registra no log encadeado do banco (hash calculado pelo Postgres). Falha de auditoria não derruba a ação, mas é sinalizada no log do Worker. */
async function auditApi(env: Env, ctx: Ctx | null, fetcher: typeof fetch, action: string, resource: string, result: 'ok' | 'denied' | 'error' = 'ok'): Promise<void> {
  if (!ctx?.orgId || !env.SUPABASE_URL || !env.SUPABASE_PUBLISHABLE_KEY) return;
  try {
    const r = await fetcher(`${env.SUPABASE_URL}/rest/v1/rpc/audit_append`, { method: 'POST', headers: { authorization: `Bearer ${ctx.token}`, apikey: env.SUPABASE_PUBLISHABLE_KEY, 'content-type': 'application/json' },
      body: JSON.stringify({ p_org: ctx.orgId, p_action: action, p_resource: resource, p_result: result, p_source: 'api' }) });
    if (!r.ok) console.warn(`audit_append falhou (${r.status}) — aplique a migration 0004 no Assistente.`);
  } catch { console.warn('audit_append inacessível'); }
}
function requireVault(env: Env): string {
  if (!env.VAULT_KEY) throw new HttpError(503, 'Cofre não configurado (VAULT_KEY ausente).');
  return env.VAULT_KEY;
}

const metaKey = (id: string) => `meta:supabase:${id}`;
const secretKey = (id: string) => `secret:supabase:${id}`;
const bindKey = (projectId: string) => `binding:${projectId}`;

async function readAll<T>(env: Env, prefix: string): Promise<T[]> {
  const { keys } = await env.VAULT.list({ prefix });
  return Promise.all(keys.map(async (k) => JSON.parse((await env.VAULT.get(k.name))!) as T));
}
const listAccounts = async (env: Env) => (await readAll<SupabaseAccount>(env, 'meta:supabase:')).sort((a, b) => a.label.localeCompare(b.label));
async function getAccount(env: Env, id: string): Promise<SupabaseAccount> {
  const raw = await env.VAULT.get(metaKey(id));
  if (!raw) throw new HttpError(404, 'Conta não encontrada.');
  return JSON.parse(raw) as SupabaseAccount;
}
/** Abre o cliente da conta. O token é decifrado só em memória, nunca retornado. */
async function client(env: Env, id: string, fetcher: typeof fetch): Promise<SupabaseManagement> {
  const sealed = await env.VAULT.get(secretKey(id));
  if (!sealed) throw new HttpError(404, 'Credencial revogada.');
  return new SupabaseManagement(await unseal(sealed, requireVault(env), id), fetcher);
}
const occupies = (status: string) => !/PAUSED|REMOVED|INACTIVE/i.test(status);
async function refresh(env: Env, acc: SupabaseAccount, fetcher: typeof fetch): Promise<SupabaseAccount> {
  try {
    const api = await client(env, acc.id, fetcher);
    const [orgs, projects] = await Promise.all([safeOrganizations(api), api.projects()]);
    acc = { ...acc, status: 'active', organizations: orgs.map((o) => o.name), projectCount: projects.filter((p) => occupies(p.status)).length, lastCheckedAt: Date.now() };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    acc = { ...acc, status: /inválido/.test(String(e)) ? 'invalid' : acc.status, lastCheckedAt: Date.now() };
  }
  await env.VAULT.put(metaKey(acc.id), JSON.stringify(acc));
  return acc;
}


/** Token de uma conexão (a escolhida, ou a mais recente ativa). Decifrado só em memória. */
async function connToken(env: Env, provider: 'github' | 'cloudflare', id?: string): Promise<{ token: string; conn: ProviderConnection }> {
  const all = (await readAll<ProviderConnection>(env, 'meta:conn:')).filter((c) => c.provider === provider && c.status === 'active');
  const conn = id ? all.find((c) => c.id === id) : all.sort((a, b) => b.lastCheckedAt - a.lastCheckedAt)[0];
  if (!conn) throw new HttpError(409, id ? 'Conexão não encontrada ou revogada.' : `Conecte o ${provider === 'github' ? 'GitHub' : 'Cloudflare'} no Assistente primeiro.`);
  const sealed = await env.VAULT.get(`secret:conn:${conn.id}`);
  if (!sealed) throw new HttpError(409, 'Credencial revogada.');
  return { token: await unseal(sealed, requireVault(env), conn.id), conn };
}
async function cfAccount(token: string, wanted: string | undefined, fetcher: typeof fetch): Promise<string> {
  const accs = await cloudflareAccounts(token, fetcher);
  if (wanted) { if (!accs.some((a) => a.id === wanted)) throw new HttpError(404, 'Essa conta Cloudflare não pertence ao token.'); return wanted; }
  if (accs.length !== 1) throw new HttpError(409, `O token da Cloudflare enxerga ${accs.length} contas: escolha uma.`);
  return accs[0]!.id;
}
const DEPLOY_FILE = 'deploy.yml', SCRIPT = 'uob-api';

export async function handle(req: Request, env: Env, fetcher: typeof fetch = fetch): Promise<Response> {
  const { pathname } = new URL(req.url);
  const m = req.method;
  let ctx: Ctx | null = null;
  const aud = (action: string, resource: string, result: 'ok' | 'denied' | 'error' = 'ok') => auditApi(env, ctx, fetcher, action, resource, result);
  if (m === 'OPTIONS') return new Response(null, { headers: CORS });
  try {
    if (pathname === '/health') return json({ status: 'ok', env: env.ENVIRONMENT, vault: Boolean(env.VAULT_KEY), auth: Boolean(env.SUPABASE_URL && env.SUPABASE_PUBLISHABLE_KEY), constitutionConfigured: Boolean(env.CONSTITUTION_HASH), at: new Date().toISOString() });
    if (pathname === '/api/policy/evaluate' && m === 'POST') {
      const b = await body<{ op: Operation; rules: PolicyRule[]; mode: AutonomyMode }>(req);
      return json(evaluate(b.op, { actor: { id: 'api', kind: 'agent' }, state: 'ACTIVE', mode: b.mode, rules: b.rules ?? [] }));
    }
    if (pathname === '/api/lea/validate' && m === 'POST') return json(validateCommand(await body(req)));

    if (/^\/api\/(supabase|bindings|connections|publish)/.test(pathname)) ctx = await requireOwner(req, env, fetcher);

    /* ── Supabase multi-conta ── */
    if (pathname === '/api/supabase/accounts' && m === 'GET') return json(await listAccounts(env));

    if (pathname === '/api/supabase/accounts' && m === 'POST') {
      const b = await body<{ label: string; token: string; projectLimit: number }>(req);
      const label = String(b.label ?? '').trim().slice(0, 60);
      if (!label) throw new HttpError(400, 'Informe um nome para a conta.');
      b.token = String(b.token ?? '').trim().replace(/^["']|["']$/g, '');
      if (!isSupabasePat(b.token)) throw new HttpError(400, 'Token inválido: use um Personal Access Token (sbp_…).');
      const limit = Math.max(1, Math.min(100, Math.floor(Number(b.projectLimit) || 2)));
      const api = new SupabaseManagement(b.token.trim(), fetcher);
      const [orgs, projects] = await Promise.all([safeOrganizations(api), api.projects()]); // valida antes de guardar
      const id = crypto.randomUUID();
      await env.VAULT.put(secretKey(id), await seal(b.token.trim(), requireVault(env), id));
      const acc: SupabaseAccount = { id, label, authMethod: 'pat', projectLimit: limit, organizations: orgs.map((o) => o.name),
        projectCount: projects.filter((p) => occupies(p.status)).length, status: 'active', lastCheckedAt: Date.now() };
      await env.VAULT.put(metaKey(id), JSON.stringify(acc));
      await aud('supabase.account.add', `${label}`);
      return json(acc, 201);
    }

    const accMatch = pathname.match(/^\/api\/supabase\/accounts\/([\w-]+)(\/(projects|refresh|migrations))?$/);
    if (accMatch) {
      const id = accMatch[1]!;
      const acc = await getAccount(env, id);
      const sub = accMatch[3];
      if (sub === 'projects' && m === 'GET') return json(await (await client(env, id, fetcher)).projects());
      if (sub === 'refresh' && m === 'POST') return json(await refresh(env, acc, fetcher));
      if (sub === 'migrations' && (m === 'GET' || m === 'POST')) {
        if (acc.status !== 'active') throw new HttpError(409, `Conta ${acc.status}.`);
        const ref = m === 'GET' ? new URL(req.url).searchParams.get('ref') : (await body<{ projectRef?: string }>(req)).projectRef;
        if (!ref || !/^[a-z0-9]{20}$/.test(ref)) throw new HttpError(400, 'Referência de projeto inválida.');
        const api = await client(env, id, fetcher);
        if (!(await api.projects()).some((p) => p.ref === ref)) throw new HttpError(404, 'Esse projeto não pertence à conta selecionada.');
        const exec = (q: string) => api.query(ref, q);
        try {
          if (m === 'GET') return json(await migrationStatus(exec, MIGRATIONS));
          const res = await apply(exec, MIGRATIONS);
          await aud('migrations.apply', `${acc.label}/${ref}: ${res.done.map((d) => `${d.name}=${d.action}`).join(',') || 'nada a aplicar'}`);
          return json(res);
        } catch (e) { throw new HttpError(/Divergência/.test(String(e)) ? 409 : 400, (e as Error).message); }
      }
      if (!sub && m === 'POST') {
        const b = await body<{ label?: string; projectLimit?: number }>(req);
        const next = { ...acc, label: b.label?.trim().slice(0, 60) || acc.label, projectLimit: b.projectLimit ? Math.max(1, Math.floor(b.projectLimit)) : acc.projectLimit };
        await env.VAULT.put(metaKey(id), JSON.stringify(next));
        return json(next);
      }
      if (!sub && m === 'DELETE') { // revoga: apaga o segredo, mantém metadados para histórico
        await env.VAULT.delete(secretKey(id));
        const next = { ...acc, status: 'revoked' as const };
        await env.VAULT.put(metaKey(id), JSON.stringify(next));
        await aud('supabase.account.revoke', acc.label);
        return json(next);
      }
    }

    if (pathname === '/api/supabase/suggest' && m === 'GET') {
      return json({ account: pickAccountForNewProject(await listAccounts(env), new URL(req.url).searchParams.get('preferred') ?? undefined) });
    }

    if (pathname === '/api/bindings' && m === 'GET') return json(await readAll<ProjectBinding>(env, 'binding:'));
    if (pathname === '/api/bindings' && m === 'POST') {
      const b = await body<{ projectId: string; accountId: string; projectRef: string }>(req);
      const projectId = String(b.projectId ?? '').trim().slice(0, 80);
      if (!/^[\w.-]+$/.test(projectId)) throw new HttpError(400, 'Nome de projeto inválido.');
      const acc = await getAccount(env, b.accountId);
      if (acc.status !== 'active') throw new HttpError(409, `Conta ${acc.status}.`);
      if (!(await (await client(env, acc.id, fetcher)).projects()).some((p) => p.ref === b.projectRef)) throw new HttpError(404, 'Esse projeto Supabase não pertence à conta selecionada.');
      const binding: ProjectBinding = { projectId, accountId: acc.id, projectRef: b.projectRef, boundAt: Date.now() };
      await env.VAULT.put(bindKey(projectId), JSON.stringify(binding));
      await aud('binding.set', `${projectId} -> ${acc.label}/${b.projectRef}`);
      return json(binding, 201);
    }

    /* ── GitHub / Cloudflare: valida o token, cifra no cofre, guarda só metadados ── */
    if (pathname === '/api/connections' && m === 'GET') return json(await readAll<ProviderConnection>(env, 'meta:conn:'));
    const prov = pathname.match(/^\/api\/connections\/(github|cloudflare)$/);
    if (prov && m === 'POST') {
      const provider = prov[1] as 'github' | 'cloudflare';
      const b = await body<{ label?: string; token?: string; repo?: string }>(req);
      const token = String(b.token ?? '').trim();
      if (token.length < 20 || token.length > 400 || /\s/.test(token)) throw new HttpError(400, 'Token inválido.');
      const label = String(b.label ?? '').trim().slice(0, 60) || (provider === 'github' ? 'GitHub' : 'Cloudflare');
      const v = provider === 'github' ? await verifyGithub(token, b.repo?.trim() || undefined, fetcher) : await verifyCloudflare(token, fetcher);
      if (!v.ok) throw new HttpError(400, v.error ?? 'Token recusado.');
      const id = crypto.randomUUID();
      await env.VAULT.put(`secret:conn:${id}`, await seal(token, requireVault(env), id));
      const conn: ProviderConnection = { id, provider, label, status: 'active', details: v.details, warnings: v.warnings, lastCheckedAt: Date.now(), ...(provider === 'github' && b.repo?.trim() ? { repo: b.repo.trim() } : {}) };
      await env.VAULT.put(`meta:conn:${id}`, JSON.stringify(conn));
      await aud(`connection.add:${provider}`, label);
      return json(conn, 201);
    }
    const tgt = pathname.match(/^\/api\/connections\/([\w-]+)\/targets$/);
    if (tgt && m === 'GET') {
      const raw = await env.VAULT.get(`meta:conn:${tgt[1]}`);
      if (!raw) throw new HttpError(404, 'Conexão não encontrada.');
      const prov = (JSON.parse(raw) as ProviderConnection).provider;
      const { token } = await connToken(env, prov, tgt[1]);
      if (prov === 'cloudflare') return json({ accounts: await cloudflareAccounts(token, fetcher) });
      const r = await fetcher('https://api.github.com/user/repos?per_page=100&sort=updated', { headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'uob' } });
      if (!r.ok) throw new HttpError(400, `GitHub recusou a listagem (${r.status}).`);
      return json({ repos: ((await r.json()) as { full_name: string; permissions?: { push?: boolean } }[]).map((x) => ({ name: x.full_name, push: Boolean(x.permissions?.push) })) });
    }
    const del = pathname.match(/^\/api\/connections\/([\w-]+)$/);
    if (del && m === 'DELETE') {
      const raw = await env.VAULT.get(`meta:conn:${del[1]}`);
      if (!raw) throw new HttpError(404, 'Conexão não encontrada.');
      await env.VAULT.delete(`secret:conn:${del[1]}`);
      const next = { ...(JSON.parse(raw) as ProviderConnection), status: 'revoked' as const };
      await env.VAULT.put(`meta:conn:${del[1]}`, JSON.stringify(next));
      await aud(`connection.revoke:${next.provider}`, next.label);
      return json(next);
    }


    /* ── Publicação: o bot faz os passos que antes eram manuais ── */
    const repoOk = (r: string | undefined): string => { if (!r || !/^[\w.-]+\/[\w.-]+$/.test(r) || r.split('/').some((x) => x === '.' || x === '..')) throw new HttpError(400, 'Escolha o repositório (dono/nome).'); return r; };
    if (pathname === '/api/publish/start' && m === 'POST') {
      const b = await body<{ githubId?: string; repo?: string; cloudflareId?: string; cloudflareAccountId?: string }>(req);
      const { token: ghTok, conn } = await connToken(env, 'github', b.githubId);
      const { token: cfTok } = await connToken(env, 'cloudflare', b.cloudflareId);
      const repo = repoOk(b.repo ?? conn.repo);
      const account = await cfAccount(cfTok, b.cloudflareAccountId, fetcher);
      await putGithubSecret(ghTok, repo, 'CLOUDFLARE_API_TOKEN', cfTok, fetcher);
      await putGithubSecret(ghTok, repo, 'CLOUDFLARE_ACCOUNT_ID', account, fetcher);
      const since = Date.now();
      await dispatchWorkflow(ghTok, repo, DEPLOY_FILE, 'main', fetcher);
      await aud('publish.start', `${repo} -> cloudflare:${account}`);
      return json({ started: true, since });
    }
    if (pathname === '/api/publish/status' && m === 'GET') {
      const q = new URL(req.url).searchParams;
      const { token, conn } = await connToken(env, 'github', q.get('githubId') ?? undefined);
      return json(await latestRun(token, repoOk(q.get('repo') ?? conn.repo), DEPLOY_FILE, Number(q.get('since')) || 0, fetcher));
    }
    if (pathname === '/api/publish/finish' && m === 'POST') {
      const b = await body<{ cloudflareId?: string; cloudflareAccountId?: string; supabaseAccountId?: string }>(req);
      const { token: cfTok } = await connToken(env, 'cloudflare', b.cloudflareId);
      const account = await cfAccount(cfTok, b.cloudflareAccountId, fetcher);
      const url = await workersUrl(cfTok, account, SCRIPT, fetcher);
      const ref = new URL(env.SUPABASE_URL ?? 'http://x').hostname.split('.')[0]!;
      let done = false;
      const candidates = (await listAccounts(env)).filter((a) => a.status === 'active' && (!b.supabaseAccountId || a.id === b.supabaseAccountId));
      for (const acc of candidates) {
        const api = await client(env, acc.id, fetcher);
        if ((await api.projects()).some((p) => p.ref === ref)) { await setSupabaseAuthUrl(await unseal((await env.VAULT.get(secretKey(acc.id)))!, requireVault(env), acc.id), ref, url, fetcher); done = true; break; }
      }
      if (!done) throw new HttpError(409, 'Nenhuma conta Supabase selecionada contém o projeto de login do bot.');
      await aud('publish.finish', url);
      return json({ url, dashboardUrl: `https://dash.cloudflare.com/${account}/workers/services/view/${SCRIPT}/production`, supabaseUrlsConfigured: true });
    }

    return json({ error: 'not_found' }, 404);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 400;
    if (ctx && m !== 'GET' && status !== 401) await aud(`api.falha:${m} ${pathname}`, redact(String((e as Error).message)).slice(0, 200), status === 403 ? 'denied' : 'error');
    return json({ error: redact(String((e as Error).message)) }, status);
  }
}

export default { fetch: (req: Request, env: Env) => handle(req, env) };
