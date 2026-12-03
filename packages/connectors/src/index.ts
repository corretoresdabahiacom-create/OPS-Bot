import type { SupabaseAccount, SupabaseProjectInfo } from '@uob/contracts';
import { redact } from '@uob/security';
export * from './migrator';
export * from './verify';
export * from './publish';
export * from './llm';
export * from './media';
export * from './runner';
export * from './browser';
export * from './opscheck';
export { MIGRATIONS } from './migrations.generated';

export const SUPABASE_API = 'https://api.supabase.com';
export const isSupabasePat = (t: string) => /^sbp_[A-Za-z0-9_]{20,}$/.test(t.trim());

/** Token válido, mas sem alguma permissão (token com escopo restrito). */
export class PermissionError extends Error {
  constructor(public missing: string[], public status: number) {
    super(`O token do Supabase não tem a(s) permissão(ões): ${missing.join(', ')}. Em Account → Access Tokens, gere um token com essas permissões marcadas (ou acesso total) e cole de novo.`);
  }
}
/** Lê a resposta 401/403 do Supabase e devolve o erro mais claro possível. */
async function denied(r: Response): Promise<Error> {
  const raw = await r.text().catch(() => '');
  try {
    const j = JSON.parse(raw) as { error?: { missing_permissions?: string[] } };
    if (j.error?.missing_permissions?.length) return new PermissionError(j.error.missing_permissions, r.status);
  } catch { /* não é JSON */ }
  const body = raw.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 160);
  return new Error(`Supabase recusou o token (HTTP ${r.status})${body ? `: ${body}` : ''}. Gere um token novo em Account → Access Tokens e cole inteiro, começando por sbp_.`);
}
/** Organizações são só informativas: sem a permissão organizations_read o bot segue sem elas. */
export async function safeOrganizations(api: { organizations(): Promise<{ id: string; slug?: string; name: string }[]> }) {
  try { return await api.organizations(); } catch (e) {
    if (e instanceof PermissionError && e.missing.every((m) => m === 'organizations_read')) return [];
    throw e;
  }
}

/** Cliente mínimo da Supabase Management API. O token só existe dentro do backend. */
export const SUPABASE_LOG_SOURCES = ['edge_logs', 'postgres_logs', 'auth_logs', 'function_logs'] as const;
export type SupabaseLogSource = (typeof SUPABASE_LOG_SOURCES)[number];
/** Timestamps de log vêm em microssegundos (número) ou texto; devolve ISO. */
export const logTime = (t: unknown) => { const n = Number(t); if (Number.isFinite(n) && n > 0) return new Date(n > 1e14 ? n / 1000 : n > 1e11 ? n : n * 1000).toISOString(); const d = Date.parse(String(t)); return Number.isFinite(d) ? new Date(d).toISOString() : String(t ?? '').slice(0, 40); };
export class SupabaseManagement {
  private fetcher: typeof fetch;
  constructor(private token: string, fetcher: typeof fetch = fetch) {
    // Envolve o fetch: em Workers, chamar fetch com `this` diferente lança "Illegal invocation".
    this.fetcher = ((i: RequestInfo | URL, n?: RequestInit) => fetcher(i, n)) as typeof fetch;
  }
  private async get<T>(path: string): Promise<T> {
    const r = await this.fetcher(`${SUPABASE_API}${path}`, { headers: { authorization: `Bearer ${this.token}`, 'user-agent': 'uob-bot/1.0', accept: 'application/json' } });
    if (r.status === 401 || r.status === 403) throw await denied(r);
    if (!r.ok) throw new Error(`Supabase API ${r.status}`);
    return r.json() as Promise<T>;
  }
  /** `slug` é o identificador atual; `id` está obsoleto na API (mantido só para contas antigas). */
  organizations() { return this.get<{ id: string; slug?: string; name: string }[]>('/v1/organizations'); }
  async projects(): Promise<SupabaseProjectInfo[]> {
    const list = await this.get<{ id: string; name: string; region: string; status: string; organization_id: string }[]>('/v1/projects');
    return list.map((p) => ({ ref: p.id, name: p.name, region: p.region, status: p.status, organizationId: p.organization_id }));
  }
  /** Cria um projeto. A senha do banco é gerada pelo chamador e nunca volta nesta resposta. */
  /** API atual: `organization_slug` é obrigatório e a região vai em `region_selection` (`organization_id` e `region` estão obsoletos). */
  async createProject(a: { name: string; organizationSlug: string; region: string; dbPass: string }): Promise<{ ref: string; name: string; status: string }> {
    const r = await this.fetcher(`${SUPABASE_API}/v1/projects`, {
      method: 'POST', headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json', 'user-agent': 'uob-bot/1.0' },
      body: JSON.stringify({ name: a.name, organization_slug: a.organizationSlug, region_selection: { type: 'specific', code: a.region }, db_pass: a.dbPass }),
    });
    if (r.status === 401 || r.status === 403) throw await denied(r);
    if (!r.ok) throw new Error(`Supabase recusou criar o projeto (${r.status}): ${(await r.text()).slice(0, 300)}`);
    const j = (await r.json()) as { id: string; name: string; status: string };
    return { ref: j.id, name: j.name, status: j.status };
  }
  /** Chaves do projeto (só em memória; nunca em log/resposta). Aceita o formato novo (publishable/secret) e o legado (anon/service_role). */
  async apiKeys(ref: string): Promise<{ url: string; publishable: string; secret: string | null }> {
    const list = await this.get<{ name?: string; type?: string; api_key?: string }[]>(`/v1/projects/${encodeURIComponent(ref)}/api-keys?reveal=true`);
    const pick = (...names: string[]) => list.find((k) => k.api_key && (names.includes(String(k.type)) || names.includes(String(k.name))))?.api_key ?? null;
    const publishable = pick('publishable', 'anon'); if (!publishable) throw new Error('O projeto não tem chave pública (publishable/anon).');
    return { url: `https://${ref}.supabase.co`, publishable, secret: pick('secret', 'service_role') };
  }
  /** Configuração de login (Auth) do projeto: só os campos de URL que o bot usa. */
  /** Logs do projeto (endpoint "logs", ClickHouse; tabela única `logs`, até 24 h). Só fontes da lista; nunca SQL vindo de fora. */
  async logs(ref: string, source: SupabaseLogSource, minutes: number, errorsOnly: boolean): Promise<{ at: string; msg: string }[]> {
    if (!SUPABASE_LOG_SOURCES.includes(source)) throw new Error('fonte de log inválida');
    const end = new Date(); const start = new Date(end.getTime() - Math.min(Math.max(minutes, 5), 1440) * 60_000);
    const errs = !errorsOnly ? '' : source === 'edge_logs' ? " and match(log_attributes['response.status_code'], '^[45]')" : " and match(event_message, '(?i)error|fatal|panic|denied|failed')";
    let last = '';
    for (const col of ['source', 'source_name']) { // a documentação atual usa `source`; o aviso de migração citou `source_name`
      const q = new URLSearchParams({ sql: `select timestamp, event_message from logs where ${col} = '${source}'${errs} order by timestamp desc limit 50`, iso_timestamp_start: start.toISOString(), iso_timestamp_end: end.toISOString() });
      const r = await this.fetcher(`${SUPABASE_API}/v1/projects/${encodeURIComponent(ref)}/analytics/endpoints/logs?${q}`, { headers: { authorization: `Bearer ${this.token}`, 'user-agent': 'uob-bot/1.0', accept: 'application/json' } });
      if (r.status === 401 || r.status === 403) throw await denied(r);
      const j = (await r.json().catch(() => ({}))) as { result?: { timestamp?: unknown; event_message?: unknown }[]; error?: unknown };
      if (r.ok && !j.error) return (j.result ?? []).slice(0, 50).map((x) => ({ at: logTime(x.timestamp), msg: redact(String(x.event_message ?? '')).slice(0, 300) }));
      last = `Supabase ${r.status}: ${redact(JSON.stringify(j.error ?? '')).slice(0, 160)}`;
    }
    throw new Error(`Não consegui ler os logs (${last}).`);
  }
  authConfig(ref: string) { return this.get<{ site_url?: string | null; uri_allow_list?: string | null }>(`/v1/projects/${encodeURIComponent(ref)}/config/auth`); }
  /** PATCH /v1/projects/{ref}/config/auth (token precisa de auth_config_write). `uri_allow_list` é texto separado por vírgula. */
  async setAuthUrls(ref: string, siteUrl: string, allow: string[]): Promise<void> {
    const r = await this.fetcher(`${SUPABASE_API}/v1/projects/${encodeURIComponent(ref)}/config/auth`, {
      method: 'PATCH', headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json', 'user-agent': 'uob-bot/1.0' }, body: JSON.stringify({ site_url: siteUrl, uri_allow_list: allow.join(',') }),
    });
    if (r.status === 401 || r.status === 403) throw await denied(r);
    if (!r.ok) throw new Error(`Supabase recusou a configuração de login (${r.status}): ${(await r.text()).slice(0, 200)}`);
  }
  async query(ref: string, sql: string): Promise<Record<string, unknown>[]> {
    const r = await this.fetcher(`${SUPABASE_API}/v1/projects/${encodeURIComponent(ref)}/database/query`, {
      method: 'POST', headers: { authorization: `Bearer ${this.token}`, 'content-type': 'application/json', 'user-agent': 'uob-bot/1.0' }, body: JSON.stringify({ query: sql }),
    });
    if (r.status === 401 || r.status === 403) throw await denied(r);
    if (!r.ok) throw new Error(`Supabase rejeitou o SQL (${r.status}): ${(await r.text()).slice(0, 400)}`);
    const j = await r.json();
    return Array.isArray(j) ? (j as Record<string, unknown>[]) : [];
  }
}

export const freeSlots = (a: SupabaseAccount) => Math.max(0, a.projectLimit - a.projectCount);

/** Escolhe a conta para um NOVO projeto: preferida se tiver vaga; senão a ativa com mais vagas. */
export function pickAccountForNewProject(accounts: SupabaseAccount[], preferredId?: string): SupabaseAccount | null {
  const active = accounts.filter((a) => a.status === 'active' && freeSlots(a) > 0);
  return active.find((a) => a.id === preferredId) ?? active.sort((x, y) => freeSlots(y) - freeSlots(x))[0] ?? null;
}
