import type { AutonomyMode, Operation, PolicyRule, ProjectBinding, SupabaseAccount } from '@uob/contracts';
import { evaluate, redact, safeEqual, seal, unseal, validateCommand } from '@uob/security';
import { SupabaseManagement, isSupabasePat, pickAccountForNewProject } from '@uob/connectors';

export interface KV {
  get(key: string): Promise<string | null>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
  list(opts: { prefix: string }): Promise<{ keys: { name: string }[] }>;
}
export interface Env {
  ENVIRONMENT: string;
  CONSTITUTION_HASH?: string;
  VAULT_KEY?: string;          // secret: 32 bytes base64 — cifra os tokens
  OWNER_DEV_TOKEN?: string;    // secret provisório até Supabase Auth + MFA (Fase 2b)
  VAULT: KV;                   // binding KV
}

const MAX_BODY = 32_000;
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type,authorization', 'access-control-allow-methods': 'GET,POST,DELETE' };
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'x-content-type-options': 'nosniff', ...CORS } });
class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

async function body<T>(req: Request): Promise<T> {
  const text = await req.text();
  if (text.length > MAX_BODY) throw new HttpError(413, 'payload grande demais');
  return JSON.parse(text) as T;
}
function requireOwner(req: Request, env: Env) {
  const tok = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  if (!env.OWNER_DEV_TOKEN || !tok || !safeEqual(tok, env.OWNER_DEV_TOKEN)) throw new HttpError(401, 'Proprietário não autenticado.');
}
function requireVault(env: Env): string {
  if (!env.VAULT_KEY) throw new HttpError(503, 'Cofre não configurado (VAULT_KEY ausente).');
  return env.VAULT_KEY;
}

const metaKey = (id: string) => `meta:supabase:${id}`;
const secretKey = (id: string) => `secret:supabase:${id}`;
const bindKey = (projectId: string) => `binding:${projectId}`;

async function listAccounts(env: Env): Promise<SupabaseAccount[]> {
  const { keys } = await env.VAULT.list({ prefix: 'meta:supabase:' });
  const out = await Promise.all(keys.map(async (k) => JSON.parse((await env.VAULT.get(k.name))!) as SupabaseAccount));
  return out.sort((a, b) => a.label.localeCompare(b.label));
}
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
async function refresh(env: Env, acc: SupabaseAccount, fetcher: typeof fetch): Promise<SupabaseAccount> {
  try {
    const api = await client(env, acc.id, fetcher);
    const [orgs, projects] = await Promise.all([api.organizations(), api.projects()]);
    // Conta projetos que ocupam vaga (pausados/removidos não contam).
    const active = projects.filter((p) => !/PAUSED|REMOVED|INACTIVE/i.test(p.status));
    acc = { ...acc, status: 'active', organizations: orgs.map((o) => o.name), projectCount: active.length, lastCheckedAt: Date.now() };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    acc = { ...acc, status: /inválido/.test(String(e)) ? 'invalid' : acc.status, lastCheckedAt: Date.now() };
  }
  await env.VAULT.put(metaKey(acc.id), JSON.stringify(acc));
  return acc;
}

export async function handle(req: Request, env: Env, fetcher: typeof fetch = fetch): Promise<Response> {
  const { pathname } = new URL(req.url);
  const m = req.method;
  if (m === 'OPTIONS') return new Response(null, { headers: CORS });
  try {
    if (pathname === '/health') return json({ status: 'ok', env: env.ENVIRONMENT, vault: Boolean(env.VAULT_KEY), constitutionConfigured: Boolean(env.CONSTITUTION_HASH), at: new Date().toISOString() });
    if (pathname === '/api/policy/evaluate' && m === 'POST') {
      const b = await body<{ op: Operation; rules: PolicyRule[]; mode: AutonomyMode }>(req);
      return json(evaluate(b.op, { actor: { id: 'api', kind: 'agent' }, state: 'ACTIVE', mode: b.mode, rules: b.rules ?? [] }));
    }
    if (pathname === '/api/lea/validate' && m === 'POST') return json(validateCommand(await body(req)));

    /* ── Supabase multi-conta (somente proprietário) ── */
    if (pathname.startsWith('/api/supabase') || pathname.startsWith('/api/bindings')) requireOwner(req, env);

    if (pathname === '/api/supabase/accounts' && m === 'GET') return json(await listAccounts(env));

    if (pathname === '/api/supabase/accounts' && m === 'POST') {
      const b = await body<{ label: string; token: string; projectLimit: number }>(req);
      const label = String(b.label ?? '').trim().slice(0, 60);
      if (!label) throw new HttpError(400, 'Informe um nome para a conta.');
      if (!isSupabasePat(b.token ?? '')) throw new HttpError(400, 'Token inválido: use um Personal Access Token (sbp_…).');
      const limit = Math.max(1, Math.min(100, Math.floor(Number(b.projectLimit) || 2)));
      const api = new SupabaseManagement(b.token.trim(), fetcher);
      const [orgs, projects] = await Promise.all([api.organizations(), api.projects()]); // valida antes de guardar
      const id = crypto.randomUUID();
      await env.VAULT.put(secretKey(id), await seal(b.token.trim(), requireVault(env), id));
      const acc: SupabaseAccount = { id, label, authMethod: 'pat', projectLimit: limit, organizations: orgs.map((o) => o.name),
        projectCount: projects.filter((p) => !/PAUSED|REMOVED|INACTIVE/i.test(p.status)).length, status: 'active', lastCheckedAt: Date.now() };
      await env.VAULT.put(metaKey(id), JSON.stringify(acc));
      return json(acc, 201);
    }

    const accMatch = pathname.match(/^\/api\/supabase\/accounts\/([\w-]+)(\/(projects|refresh))?$/);
    if (accMatch) {
      const id = accMatch[1]!;
      const acc = await getAccount(env, id);
      if (accMatch[3] === 'projects' && m === 'GET') return json(await (await client(env, id, fetcher)).projects());
      if (accMatch[3] === 'refresh' && m === 'POST') return json(await refresh(env, acc, fetcher));
      if (!accMatch[3] && m === 'POST') { // atualizar nome/limite
        const b = await body<{ label?: string; projectLimit?: number }>(req);
        const next = { ...acc, label: b.label?.trim().slice(0, 60) || acc.label, projectLimit: b.projectLimit ? Math.max(1, Math.floor(b.projectLimit)) : acc.projectLimit };
        await env.VAULT.put(metaKey(id), JSON.stringify(next));
        return json(next);
      }
      if (!accMatch[3] && m === 'DELETE') { // revoga: apaga o segredo, mantém metadados para histórico
        await env.VAULT.delete(secretKey(id));
        const next = { ...acc, status: 'revoked' as const };
        await env.VAULT.put(metaKey(id), JSON.stringify(next));
        return json(next);
      }
    }

    if (pathname === '/api/supabase/suggest' && m === 'GET') {
      const pref = new URL(req.url).searchParams.get('preferred') ?? undefined;
      return json({ account: pickAccountForNewProject(await listAccounts(env), pref) });
    }

    if (pathname === '/api/bindings' && m === 'GET') {
      const { keys } = await env.VAULT.list({ prefix: 'binding:' });
      return json(await Promise.all(keys.map(async (k) => JSON.parse((await env.VAULT.get(k.name))!) as ProjectBinding)));
    }
    if (pathname === '/api/bindings' && m === 'POST') {
      const b = await body<{ projectId: string; accountId: string; projectRef: string }>(req);
      const projectId = String(b.projectId ?? '').trim().slice(0, 80);
      if (!/^[\w.-]+$/.test(projectId)) throw new HttpError(400, 'Nome de projeto inválido.');
      const acc = await getAccount(env, b.accountId);
      if (acc.status !== 'active') throw new HttpError(409, `Conta ${acc.status}.`);
      // Confirma que o projeto Supabase pertence de fato a essa conta.
      const owned = (await (await client(env, acc.id, fetcher)).projects()).some((p) => p.ref === b.projectRef);
      if (!owned) throw new HttpError(404, 'Esse projeto Supabase não pertence à conta selecionada.');
      const binding: ProjectBinding = { projectId, accountId: acc.id, projectRef: b.projectRef, boundAt: Date.now() };
      await env.VAULT.put(bindKey(projectId), JSON.stringify(binding));
      return json(binding, 201);
    }

    if (pathname.startsWith('/api/system/')) return json({ error: 'Controle soberano requer autenticação do proprietário (pendente: Fase 2b).' }, 501);
    return json({ error: 'not_found' }, 404);
  } catch (e) {
    const status = e instanceof HttpError ? e.status : 400;
    return json({ error: redact(String((e as Error).message)) }, status);
  }
}

export default { fetch: (req: Request, env: Env) => handle(req, env) };
