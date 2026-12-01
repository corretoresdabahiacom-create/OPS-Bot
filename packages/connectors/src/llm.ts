import { redact } from '@uob/security';
type F = typeof fetch;
export const ANTHROPIC_MODEL = 'claude-sonnet-5-5';
const URL_ = 'https://api.anthropic.com/v1/messages';
const H = (key: string) => ({ 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' });

export const isAnthropicKey = (t: string) => /^sk-ant-[A-Za-z0-9_-]{20,}$/.test(t.trim());

/** Confirma a chave com uma chamada mínima (custo desprezível). */
export async function verifyAnthropic(key: string, f: F): Promise<{ ok: boolean; details: string[]; warnings: string[]; error?: string }> {
  const r = await f('https://api.anthropic.com/v1/models?limit=1', { headers: H(key) }).catch(() => null);
  if (!r) return { ok: false, details: [], warnings: [], error: 'Não consegui falar com a Anthropic.' };
  if (r.status === 401 || r.status === 403) return { ok: false, details: [], warnings: [], error: 'Chave da Claude API recusada. Gere outra em console.anthropic.com → API Keys e cole inteira (começa com sk-ant-).' };
  if (!r.ok) return { ok: false, details: [], warnings: [], error: `Anthropic respondeu ${r.status}.` };
  return { ok: true, details: [`Modelo do orquestrador: ${ANTHROPIC_MODEL}`], warnings: ['Defina um limite de gasto mensal no console da Anthropic (Settings → Limits).'] };
}

export interface ChatMsg { role: 'user' | 'assistant'; content: string }
/** Adaptador de LLM: texto in → texto out. Limites de tokens aplicados aqui. */
export async function askClaude(key: string, system: string, messages: ChatMsg[], f: F, maxTokens = 1500, model: string = ANTHROPIC_MODEL, usage?: { inTok: number; outTok: number }): Promise<string> {
  const r = await f(URL_, { method: 'POST', headers: H(key), body: JSON.stringify({ model, max_tokens: Math.min(maxTokens, 4000), system, messages }) });
  if (r.status === 401 || r.status === 403) throw new Error('A chave da Claude API foi recusada (revogada ou sem crédito). Conecte outra no chat.');
  if (r.status === 429) throw new Error('Limite de uso da Claude API atingido (429). Tente em instantes.');
  if (!r.ok) {
    const raw = await r.text().catch(() => '');
    let why = ''; try { why = (JSON.parse(raw) as { error?: { message?: string } }).error?.message ?? ''; } catch { /* sem JSON */ }
    const hint = /credit balance/i.test(why) ? ' Adicione crédito em console.anthropic.com → Plans & Billing.' : '';
    throw new Error(`Claude API respondeu ${r.status}${why ? `: ${redact(why).slice(0, 220)}` : ''}.${hint}`);
  }
  const j = (await r.json()) as { content?: { type: string; text?: string }[]; usage?: { input_tokens?: number; output_tokens?: number } };
  if (usage) { usage.inTok += j.usage?.input_tokens ?? 0; usage.outTok += j.usage?.output_tokens ?? 0; }
  return (j.content ?? []).filter((c) => c.type === 'text').map((c) => c.text ?? '').join('');
}

/** Extrai o primeiro objeto JSON da resposta (tolera cercas de código e texto ao redor). */
export function extractJson(text: string): unknown {
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('A resposta do modelo não veio em JSON.');
  return JSON.parse(text.slice(a, b + 1));
}

/* ───────── Provedores reserva (queda em cadeia quando o Claude fica sem crédito/limite) ───────── */
export type LlmProvider = 'anthropic' | 'gemini' | 'workers-ai' | 'groq' | 'openrouter' | 'deepseek';
export const LLM_PROVIDERS: LlmProvider[] = ['anthropic', 'gemini', 'workers-ai', 'groq', 'openrouter', 'deepseek'];
export const KEY_PROVIDERS = ['anthropic', 'gemini', 'groq', 'openrouter', 'deepseek'] as const;
/** Modelos padrão (editáveis pelo dono; se um id sumir, o provedor falha e a cadeia segue para o próximo). */
export const DEFAULT_MODELS: Record<LlmProvider, string> = { anthropic: ANTHROPIC_MODEL, gemini: 'gemini-2.5-flash', 'workers-ai': '@cf/meta/llama-3.3-70b-instruct-fp8-fast', groq: 'llama-3.3-70b-versatile', openrouter: 'meta-llama/llama-3.3-70b-instruct:free', deepseek: 'deepseek-chat' };
const KEY_RE: Record<Exclude<LlmProvider, 'anthropic' | 'workers-ai'>, RegExp> = { gemini: /^AIza[\w-]{30,60}$/, groq: /^gsk_[A-Za-z0-9]{30,80}$/, openrouter: /^sk-or-[\w-]{20,120}$/, deepseek: /^sk-[A-Za-z0-9]{24,80}$/ };
export const isProviderKey = (p: string, t: string): boolean => p === 'anthropic' ? isAnthropicKey(t) : p in KEY_RE && KEY_RE[p as keyof typeof KEY_RE].test(t.trim());
const OPENAI_BASE: Record<'gemini' | 'groq' | 'openrouter' | 'deepseek', string> = { gemini: 'https://generativelanguage.googleapis.com/v1beta/openai', groq: 'https://api.groq.com/openai/v1', openrouter: 'https://openrouter.ai/api/v1', deepseek: 'https://api.deepseek.com' };

/** Por que uma chamada falhou: decide se vale cair para o próximo provedor. */
export class LlmError extends Error { constructor(public kind: 'no_credit' | 'auth' | 'rate' | 'server' | 'network' | 'other', message: string) { super(message); } }
const kindOf = (status: number, why: string): LlmError['kind'] => status === 401 || status === 403 ? 'auth' : status === 402 || /credit|quota|billing|insufficient/i.test(why) ? 'no_credit' : status === 429 ? 'rate' : status >= 500 ? 'server' : 'other';

export async function verifyProviderKey(p: 'gemini' | 'groq' | 'openrouter' | 'deepseek', key: string, f: F): Promise<{ ok: boolean; details: string[]; warnings: string[]; error?: string }> {
  const url = p === 'openrouter' ? 'https://openrouter.ai/api/v1/auth/key' : `${OPENAI_BASE[p]}/models`;
  const r = await f(url, { headers: { authorization: `Bearer ${key}` } }).catch(() => null);
  if (!r) return { ok: false, details: [], warnings: [], error: `Não consegui falar com ${p}.` };
  if (r.status === 401 || r.status === 403) return { ok: false, details: [], warnings: [], error: `Chave de ${p} recusada.` };
  if (!r.ok && r.status !== 402 && r.status !== 429) return { ok: false, details: [], warnings: [], error: `${p} respondeu ${r.status}.` };
  return { ok: true, details: [`Modelo padrão: ${DEFAULT_MODELS[p]}`], warnings: ['Camadas gratuitas podem usar suas mensagens para melhorar os modelos do provedor; segredos já são removidos antes do envio.'] };
}

/** Provedores no formato OpenAI (Gemini, Groq, OpenRouter, DeepSeek): texto in → texto out. */
export async function askOpenAICompat(p: 'gemini' | 'groq' | 'openrouter' | 'deepseek', key: string, model: string, system: string, messages: ChatMsg[], f: F, maxTokens = 1500, usage?: { inTok: number; outTok: number }): Promise<string> {
  let r: Response;
  try { r = await f(`${OPENAI_BASE[p]}/chat/completions`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ model, max_tokens: Math.min(maxTokens, 4000), messages: [{ role: 'system', content: system }, ...messages] }), signal: AbortSignal.timeout(45_000) }); }
  catch { throw new LlmError('network', `${p}: sem resposta`); }
  if (!r.ok) { const raw = await r.text().catch(() => ''); let why = ''; try { const j = JSON.parse(raw) as { error?: { message?: string } | string }; why = typeof j.error === 'string' ? j.error : j.error?.message ?? ''; } catch { /* sem JSON */ } throw new LlmError(kindOf(r.status, why), `${p} respondeu ${r.status}${why ? `: ${redact(why).slice(0, 160)}` : ''}`); }
  const j = (await r.json().catch(() => ({}))) as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  const text = j.choices?.[0]?.message?.content ?? ''; if (!text) throw new LlmError('other', `${p}: resposta vazia`);
  if (usage) { usage.inTok += j.usage?.prompt_tokens ?? 0; usage.outTok += j.usage?.completion_tokens ?? 0; }
  return text;
}

/** Cloudflare Workers AI pelo binding `AI` do próprio Worker (sem chave; cota gratuita diária da conta). */
export interface AiBinding { run(model: string, input: Record<string, unknown>): Promise<unknown> }
export async function askWorkersAi(ai: AiBinding, model: string, system: string, messages: ChatMsg[], maxTokens = 1500, usage?: { inTok: number; outTok: number }): Promise<string> {
  let out: { response?: string; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  try { out = (await ai.run(model, { messages: [{ role: 'system', content: system }, ...messages], max_tokens: Math.min(maxTokens, 2000) })) as typeof out; }
  catch (e) { const m = String((e as Error)?.message ?? e); throw new LlmError(/neurons|quota|limit|capacity|429/i.test(m) ? 'no_credit' : 'server', `workers-ai: ${redact(m).slice(0, 160)}`); }
  if (!out?.response) throw new LlmError('other', 'workers-ai: resposta vazia');
  if (usage) { usage.inTok += out.usage?.prompt_tokens ?? 0; usage.outTok += out.usage?.completion_tokens ?? 0; }
  return out.response;
}
