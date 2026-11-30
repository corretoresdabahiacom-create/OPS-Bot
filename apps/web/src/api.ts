import { sb } from './supabase';
export const API = (import.meta as unknown as { env: Record<string, string | undefined> }).env.VITE_API_URL ?? (location.hostname === 'localhost' ? 'http://localhost:8787' : '');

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
  if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
  return j as T;
}
