import { sb } from './supabase';
export const API = (import.meta as unknown as { env: Record<string, string | undefined> }).env.VITE_API_URL || (location.hostname === 'localhost' ? 'http://localhost:8787' : '');

/** Chamada à API do bot autenticada com a sessão (MFA) do próprio login. Nada de chave manual. */
export async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const { data } = await sb.auth.getSession();
  let r: Response;
  try {
    r = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${data.session?.access_token ?? ''}` }, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new Error(`API do bot offline (${API}). Rode "npm run dev" na pasta do projeto.`);
  }
  const j = (await r.json().catch(() => ({}))) as { error?: string };
  if (r.status === 401 && data.session) { await sb.auth.signOut(); throw new Error('Sessão encerrada (revogada ou expirada). Entre novamente.'); } // ex.: sistema DESATIVADO revoga as sessões
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j as T;
}

/** Busca uma imagem protegida (evidência) com a sessão do login e devolve uma URL local. */
export async function apiImage(path: string): Promise<string> {
  const { data } = await sb.auth.getSession();
  const r = await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${data.session?.access_token ?? ''}` } });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return URL.createObjectURL(await r.blob());
}

/** Como apiImage, mas via POST com corpo JSON (ex.: geração de imagem/vídeo sob demanda). */
export async function apiBlobPost(path: string, body: unknown): Promise<string> {
  const { data } = await sb.auth.getSession();
  const r = await fetch(`${API}${path}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${data.session?.access_token ?? ''}` }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.text().catch(() => '')) || `HTTP ${r.status}`);
  return URL.createObjectURL(await r.blob());
}

/** Atualização periódica que PAUSA com a aba escondida e economiza a cota diária do KV (plano gratuito). */
export function poll(fn: () => void, ms: number): () => void {
  const tick = () => { if (!document.hidden) fn(); };
  const i = setInterval(tick, ms); const vis = () => { if (!document.hidden) fn(); };
  document.addEventListener('visibilitychange', vis);
  return () => { clearInterval(i); document.removeEventListener('visibilitychange', vis); };
}
