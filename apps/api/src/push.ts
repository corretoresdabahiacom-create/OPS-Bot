/** Web Push "sem carga": o aviso não leva dado nenhum (nem título de tarefa). A aprovação em si continua exigindo login + MFA no painel. */
export interface PushSub { endpoint: string; at: number }
export interface VapidKeys { publicKey: string; privateJwk: JsonWebKey }

const HOSTS = [/^fcm\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)notify\.windows\.com$/, /(^|\.)push\.apple\.com$/, /^updates-autopush\.(stage\.)?mozaws\.net$/];
/** Anti-SSRF: só https e só serviços de push conhecidos. */
export function allowedEndpoint(u: string): boolean {
  try { const x = new URL(u); return x.protocol === 'https:' && !x.username && !x.password && HOSTS.some((r) => r.test(x.hostname)) && u.length <= 600; } catch { return false; }
}
const b64u = (b: ArrayBuffer | Uint8Array) => { let s = ''; for (const c of new Uint8Array(b)) s += String.fromCharCode(c); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const enc = (o: unknown) => b64u(new TextEncoder().encode(JSON.stringify(o)));

export async function generateVapid(): Promise<VapidKeys> {
  const kp = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  return { publicKey: b64u(await crypto.subtle.exportKey('raw', kp.publicKey)), privateJwk: await crypto.subtle.exportKey('jwk', kp.privateKey) };
}
/** JWT ES256 (VAPID, RFC 8292). O WebCrypto já devolve r||s, formato exigido pelo JWS. */
export async function vapidJwt(k: VapidKeys, endpoint: string, subject: string, nowSec = Math.floor(Date.now() / 1000)): Promise<string> {
  const head = `${enc({ typ: 'JWT', alg: 'ES256' })}.${enc({ aud: new URL(endpoint).origin, exp: nowSec + 12 * 3600, sub: subject })}`;
  const key = await crypto.subtle.importKey('jwk', k.privateJwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return `${head}.${b64u(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(head)))}`;
}
/** Envia o aviso vazio. Devolve 'gone' quando o aparelho cancelou (404/410) para o chamador removê-lo. */
export async function sendTickle(f: typeof fetch, k: VapidKeys, sub: PushSub, subject: string): Promise<'ok' | 'gone' | 'fail'> {
  if (!allowedEndpoint(sub.endpoint)) return 'gone';
  try {
    const r = await f(sub.endpoint, { method: 'POST', headers: { authorization: `vapid t=${await vapidJwt(k, sub.endpoint, subject)}, k=${k.publicKey}`, ttl: '3600', urgency: 'high', 'content-length': '0' } });
    return r.ok ? 'ok' : r.status === 404 || r.status === 410 ? 'gone' : 'fail';
  } catch { return 'fail'; }
}
