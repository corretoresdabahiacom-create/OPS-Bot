import nacl from 'tweetnacl';
import { blake2b } from 'blakejs';

type F = typeof fetch;
const GH = 'https://api.github.com';
const CF = 'https://api.cloudflare.com/client/v4';
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** libsodium crypto_box_seal em JS puro (formato exigido pelos Secrets do GitHub). */
export function sealBox(message: string, publicKeyB64: string): string {
  const pk = unb64(publicKeyB64);
  const eph = nacl.box.keyPair();
  const nonceInput = new Uint8Array(64); nonceInput.set(eph.publicKey); nonceInput.set(pk, 32);
  const nonce = blake2b(nonceInput, undefined, 24);
  const box = nacl.box(new TextEncoder().encode(message), nonce, pk, eph.secretKey);
  const out = new Uint8Array(32 + box.length); out.set(eph.publicKey); out.set(box, 32);
  return b64(out);
}
/** Inverso (usado nos testes para provar compatibilidade). */
export function openSealed(sealedB64: string, publicKey: Uint8Array, secretKey: Uint8Array): string | null {
  const s = unb64(sealedB64); const epk = s.slice(0, 32);
  const nonceInput = new Uint8Array(64); nonceInput.set(epk); nonceInput.set(publicKey, 32);
  const m = nacl.box.open(s.slice(32), blake2b(nonceInput, undefined, 24), epk, secretKey);
  return m ? new TextDecoder().decode(m) : null;
}

const gh = (token: string, f: F, path: string, init: RequestInit = {}) =>
  f(`${GH}${path}`, { ...init, headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'content-type': 'application/json', 'user-agent': 'uob', ...(init.headers ?? {}) } });

export async function putGithubSecret(token: string, repo: string, name: string, value: string, f: F = fetch): Promise<void> {
  const k = await gh(token, f, `/repos/${repo}/actions/secrets/public-key`);
  if (!k.ok) throw new Error(k.status === 403 || k.status === 404 ? 'Token do GitHub sem permissão "Secrets: Read and write" neste repositório.' : `GitHub recusou (${k.status}).`);
  const { key, key_id } = (await k.json()) as { key: string; key_id: string };
  const r = await gh(token, f, `/repos/${repo}/actions/secrets/${name}`, { method: 'PUT', body: JSON.stringify({ encrypted_value: sealBox(value, key), key_id }) });
  if (!r.ok) throw new Error(`Não consegui gravar o secret ${name} (${r.status}).`);
}
export async function dispatchWorkflow(token: string, repo: string, file: string, ref: string, f: F = fetch): Promise<void> {
  const r = await gh(token, f, `/repos/${repo}/actions/workflows/${file}/dispatches`, { method: 'POST', body: JSON.stringify({ ref }) });
  if (!r.ok) throw new Error(r.status === 403 || r.status === 404 ? 'Token do GitHub sem permissão "Actions: Read and write".' : `Não consegui iniciar o deploy (${r.status}).`);
}
export interface RunInfo { status: 'none' | 'queued' | 'in_progress' | 'completed'; conclusion: string | null; url: string | null }
export async function latestRun(token: string, repo: string, file: string, sinceMs: number, f: F = fetch): Promise<RunInfo> {
  const r = await gh(token, f, `/repos/${repo}/actions/workflows/${file}/runs?event=workflow_dispatch&per_page=5`);
  if (!r.ok) throw new Error(`GitHub ${r.status} ao consultar o deploy.`);
  const runs = ((await r.json()) as { workflow_runs: { status: string; conclusion: string | null; created_at: string; html_url: string }[] }).workflow_runs;
  const run = runs.find((x) => Date.parse(x.created_at) >= sinceMs - 10_000);
  return run ? { status: run.status as RunInfo['status'], conclusion: run.conclusion, url: run.html_url } : { status: 'none', conclusion: null, url: null };
}

export async function cloudflareAccounts(token: string, f: F = fetch): Promise<{ id: string; name: string }[]> {
  const r = await f(`${CF}/accounts`, { headers: { authorization: `Bearer ${token}` } });
  const j = (await r.json()) as { success: boolean; result: { id: string; name: string }[] };
  if (!j.success) throw new Error('Token da Cloudflare recusado.');
  return j.result;
}
export async function workersUrl(token: string, accountId: string, script: string, f: F = fetch): Promise<string> {
  const r = await f(`${CF}/accounts/${accountId}/workers/subdomain`, { headers: { authorization: `Bearer ${token}` } });
  const j = (await r.json()) as { success: boolean; result?: { subdomain?: string } };
  if (!j.success || !j.result?.subdomain) throw new Error('A conta Cloudflare ainda não tem subdomínio workers.dev (o primeiro deploy cria).');
  return `https://${script}.${j.result.subdomain}.workers.dev`;
}

/** Libera o login no endereço publicado (Site URL + Redirect URLs), preservando o que já existia. */
export async function setSupabaseAuthUrl(pat: string, ref: string, url: string, f: F = fetch): Promise<void> {
  const base = `https://api.supabase.com/v1/projects/${ref}/config/auth`;
  const h = { authorization: `Bearer ${pat}`, 'content-type': 'application/json' };
  const cur = await f(base, { headers: h });
  if (!cur.ok) throw new Error(`Supabase recusou a leitura da configuração (${cur.status}).`);
  const c = (await cur.json()) as { uri_allow_list?: string | null };
  const list = new Set((c.uri_allow_list ?? '').split(',').map((s) => s.trim()).filter(Boolean));
  list.add(url); list.add(`${url}/**`); list.add('http://localhost:5173');
  const r = await f(base, { method: 'PATCH', headers: h, body: JSON.stringify({ site_url: url, uri_allow_list: [...list].join(',') }) });
  if (!r.ok) throw new Error(`Supabase recusou a configuração de URLs (${r.status}).`);
}
