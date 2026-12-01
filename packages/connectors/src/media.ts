import { redact } from '@uob/security';
type F = typeof fetch;

/** Geração de imagem/vídeo: quem tem conta paga usa a própria (Segmind); Pollinations é gratuito e sem conta; Hugging Face tem nível gratuito (lento, pode falhar/enfileirar). */
export type MediaProvider = 'pollinations' | 'huggingface' | 'segmind';
export const MEDIA_IMAGE_PROVIDERS: MediaProvider[] = ['pollinations', 'huggingface', 'segmind'];
export const MEDIA_VIDEO_PROVIDERS: MediaProvider[] = ['huggingface', 'segmind'];
export const DEFAULT_MEDIA_MODELS = {
  image: { pollinations: 'flux', huggingface: 'black-forest-labs/FLUX.1-schnell', segmind: 'sdxl1.0-txt2img' },
  video: { huggingface: 'Wan-AI/Wan2.1-T2V-1.3B', segmind: 'seedance-v1-lite-text-to-video' },
} as const;
export const POLLINATIONS_RE = /^(sk|pk)_[A-Za-z0-9_-]{16,80}$/;
export const SEGMIND_RE = /^SG_[A-Za-z0-9]{20,60}$/i;

export class MediaError extends Error { constructor(message: string) { super(message); } }
const bad = (prompt: string) => !prompt.trim() || prompt.length > 2000;

/** Pollinations (API nova gen.pollinations.ai): exige chave própria (cadastro gratuito em enter.pollinations.ai). O endpoint antigo sem chave passou a responder 402 ao tráfego de servidor. */
export async function pollinationsImage(key: string, prompt: string, f: F, opts: { width?: number; height?: number; model?: string } = {}): Promise<ArrayBuffer> {
  if (bad(prompt)) throw new MediaError('Descreva a imagem (até 2000 caracteres).');
  const w = Math.min(Math.max(opts.width ?? 1024, 256), 1536), h = Math.min(Math.max(opts.height ?? 1024, 256), 1536);
  const url = `https://gen.pollinations.ai/image/${encodeURIComponent(prompt)}?width=${w}&height=${h}&nologo=true&model=${encodeURIComponent(opts.model ?? DEFAULT_MEDIA_MODELS.image.pollinations)}&seed=${Math.floor(Math.random() * 1e9)}`;
  let r: Response; try { r = await f(url, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(60_000) }); } catch { throw new MediaError('Pollinations: sem resposta (tente de novo).'); }
  if (r.status === 401 || r.status === 403) throw new MediaError('Pollinations: chave recusada.');
  if (r.status === 402) throw new MediaError('Pollinations: saldo ("pollen") insuficiente ou modelo pago — veja enter.pollinations.ai.');
  if (r.status === 429) throw new MediaError('Pollinations: limite de pedidos atingido — tente de novo em instantes.');
  if (!r.ok) throw new MediaError(`Pollinations respondeu ${r.status}.`);
  return await r.arrayBuffer();
}

export async function verifyPollinations(key: string, f: F): Promise<{ ok: boolean; details: string[]; warnings: string[]; error?: string }> {
  const r = await f('https://gen.pollinations.ai/account/balance', { headers: { authorization: `Bearer ${key}` } }).catch(() => null);
  if (!r) return { ok: false, details: [], warnings: [], error: 'Não consegui falar com a Pollinations.' };
  if (r.status === 401 || r.status === 403) return { ok: false, details: [], warnings: [], error: 'Chave da Pollinations recusada.' };
  if (!r.ok) return { ok: false, details: [], warnings: [], error: `Pollinations respondeu ${r.status}.` };
  return { ok: true, details: ['Geração de imagem (nível gratuito com chave própria).'], warnings: [] };
}

/** Hugging Face Inference (chave do usuário; nível gratuito costuma ser lento e pode falhar/enfileirar). Serve imagem e vídeo pelo mesmo formato. */
export async function hfMedia(key: string, model: string, prompt: string, f: F): Promise<ArrayBuffer> {
  if (bad(prompt)) throw new MediaError('Descreva o pedido (até 2000 caracteres).');
  let r: Response;
  try { r = await f(`https://router.huggingface.co/hf-inference/models/${encodeURIComponent(model)}`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ inputs: prompt }), signal: AbortSignal.timeout(90_000) }); }
  catch { throw new MediaError('Hugging Face: sem resposta (a camada gratuita às vezes enfileira; tente de novo em instantes).'); }
  if (r.status === 503) throw new MediaError('Hugging Face: modelo "dormindo" (nível gratuito) — tente de novo em ~1 min.');
  if (r.status === 401 || r.status === 403) throw new MediaError('Hugging Face: chave recusada.');
  if (!r.ok) { const t = await r.text().catch(() => ''); throw new MediaError(`Hugging Face respondeu ${r.status}${t ? `: ${redact(t).slice(0, 160)}` : ''}.`); }
  return await r.arrayBuffer();
}

/** Segmind (pago; chave do usuário). Modelos síncronos simples (sdxl, seedance-lite); devolve bytes direto. */
export async function segmindMedia(key: string, model: string, prompt: string, f: F): Promise<ArrayBuffer> {
  if (bad(prompt)) throw new MediaError('Descreva o pedido (até 2000 caracteres).');
  let r: Response;
  try { r = await f(`https://api.segmind.com/v1/${encodeURIComponent(model)}`, { method: 'POST', headers: { 'x-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ prompt }), signal: AbortSignal.timeout(90_000) }); }
  catch { throw new MediaError('Segmind: sem resposta.'); }
  if (r.status === 401 || r.status === 403) throw new MediaError('Segmind: chave recusada.');
  if (r.status === 402) throw new MediaError('Segmind: créditos insuficientes na conta.');
  if (!r.ok) { const t = await r.text().catch(() => ''); throw new MediaError(`Segmind respondeu ${r.status}${t ? `: ${redact(t).slice(0, 160)}` : ''}.`); }
  return await r.arrayBuffer();
}

export async function verifySegmind(key: string, f: F): Promise<{ ok: boolean; details: string[]; warnings: string[]; error?: string }> {
  const r = await f('https://api.segmind.com/v1/sdxl1.0-txt2img', { method: 'POST', headers: { 'x-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ prompt: 'teste', num_inference_steps: 1 }) }).catch(() => null);
  if (!r) return { ok: false, details: [], warnings: [], error: 'Não consegui falar com a Segmind.' };
  if (r.status === 401 || r.status === 403) return { ok: false, details: [], warnings: [], error: 'Chave da Segmind recusada.' };
  if (r.status === 402) return { ok: true, details: [], warnings: ['Chave válida, mas sem créditos agora — adicione em segmind.com.'] }; // chave válida, só sem crédito agora
  if (!r.ok && r.status !== 200) return { ok: false, details: [], warnings: [], error: `Segmind respondeu ${r.status}.` };
  return { ok: true, details: ['Geração de imagem e vídeo (pago, cobrado por geração).'], warnings: [] };
}
