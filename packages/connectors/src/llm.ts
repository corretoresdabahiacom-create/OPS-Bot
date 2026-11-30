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
