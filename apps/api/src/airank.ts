import type { LlmProvider, MediaProvider } from '@uob/connectors';

/** Tipo de tarefa que o usuário pediu no chat: decide a ordem das IAs. */
export type AiKind = 'text' | 'code' | 'saas' | 'image' | 'video';
export const AI_KINDS: AiKind[] = ['text', 'code', 'saas', 'image', 'video'];
export const KIND_LABEL: Record<AiKind, string> = { text: 'texto', code: 'programação', saas: 'SaaS/app completo', image: 'imagem', video: 'vídeo' };

const strip = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const MAKE = /\b(gere|gerar|gera|crie|criar|cria|faca|fazer|faz|desenhe|desenhar|produza|produzir|quero|me (?:de|da|manda)|renderize|anime|animar)\b/;
/** Reconhece o pedido pelo texto (sem IA, sem custo). Imagem/vídeo só quando há um verbo de criação junto, para "o vídeo do site está quebrado" não virar geração. */
export function detectKind(message: string): AiKind {
  const t = strip(message);
  if (MAKE.test(t) && /\b(video|videos|animacao|clipe|clip|filme|reels?)\b/.test(t)) return 'video';
  if (MAKE.test(t) && /\b(imagem|imagens|foto|fotos|figura|ilustracao|desenho|logo|logotipo|banner|arte|icone|wallpaper|capa|poster)\b/.test(t)) return 'image';
  if (/\b(saas|sistema|plataforma|app completo|aplicativo|site|login|cadastro|banco de dados|supabase|deploy|publicar|repositorio|crud|dashboard|painel)\b/.test(t)) return 'saas';
  if (/\b(codigo|programa|programar|funcao|bug|erro|corrig|refator|typescript|javascript|python|react|sql|api|script|html|css|teste|compila)\b/.test(t)) return 'code';
  return 'text';
}

/** Ordem padrão (melhor primeiro) para quem tem nível gratuito. Só reordena as IAs que você já conectou; as não ranqueadas vão ao fim, na sua ordem. */
export const DEFAULT_RANK: Record<'text' | 'code' | 'saas', LlmProvider[]> = {
  // 'compat' (IA que você mesmo cadastrou) vem logo depois do Claude: se você a adicionou, é porque quer usá-la
  text: ['anthropic', 'compat', 'gemini', 'mistral', 'groq', 'openai', 'openrouter', 'deepseek', 'workers-ai', 'huggingface', 'pollinations'],
  code: ['anthropic', 'compat', 'deepseek', 'gemini', 'openrouter', 'groq', 'mistral', 'openai', 'workers-ai', 'huggingface', 'pollinations'],
  saas: ['anthropic', 'compat', 'gemini', 'deepseek', 'openrouter', 'groq', 'mistral', 'openai', 'workers-ai', 'huggingface', 'pollinations'],
};
export const DEFAULT_MEDIA_RANK: Record<'image' | 'video', MediaProvider[]> = { image: ['pollinations', 'huggingface', 'segmind'], video: ['huggingface', 'segmind'] };

export function orderBy<T extends string>(list: readonly T[], rank: readonly string[]): T[] {
  const pos = (x: string) => { const i = rank.indexOf(x); return i < 0 ? rank.length + list.indexOf(x as T) : i; };
  return [...list].sort((a, b) => pos(a) - pos(b));
}

/** Ids que o bot sabe usar: só estes entram na ordem automática; o resto da busca é sugestão para você conectar. */
export const SUPPORTED: Record<string, AiKind[]> = {
  anthropic: ['text', 'code', 'saas'], gemini: ['text', 'code', 'saas'], groq: ['text', 'code', 'saas'], openrouter: ['text', 'code', 'saas'], deepseek: ['text', 'code', 'saas'],
  mistral: ['text', 'code', 'saas'], openai: ['text', 'code', 'saas'], 'workers-ai': ['text', 'code', 'saas'], huggingface: ['text', 'code', 'saas', 'image', 'video'], pollinations: ['text', 'image'], segmind: ['image', 'video'], compat: ['text', 'code', 'saas'],
};
const ALIAS: [RegExp, string][] = [[/anthropic|claude/i, 'anthropic'], [/gemini|google ai studio/i, 'gemini'], [/groq/i, 'groq'], [/openrouter/i, 'openrouter'], [/deepseek/i, 'deepseek'], [/mistral/i, 'mistral'],
  [/openai|chatgpt|gpt-/i, 'openai'], [/workers ai|cloudflare/i, 'workers-ai'], [/hugging ?face/i, 'huggingface'], [/pollinations/i, 'pollinations'], [/segmind/i, 'segmind']];
export const providerId = (name: string): string | null => ALIAS.find(([r]) => r.test(name))?.[1] ?? null;

export interface FoundAi { name: string; kinds: AiKind[]; url: string; free: string; noCard: boolean; why: string; provider: string | null }
/** Lista base, usada quando a busca na internet não está disponível. Pode estar desatualizada: confira no site antes de cadastrar. */
export const BASE_CATALOG: FoundAi[] = [
  { name: 'Google Gemini (AI Studio)', kinds: ['text', 'code', 'saas'], url: 'https://aistudio.google.com/apikey', free: 'nível gratuito com limite por minuto e por dia', noCard: true, why: 'Forte em texto longo e planejamento; rápido', provider: 'gemini' },
  { name: 'Groq', kinds: ['text', 'code', 'saas'], url: 'https://console.groq.com/keys', free: 'nível gratuito com limite por minuto', noCard: true, why: 'Muito rápido (Llama, Qwen)', provider: 'groq' },
  { name: 'OpenRouter (modelos :free)', kinds: ['text', 'code', 'saas'], url: 'https://openrouter.ai/keys', free: 'modelos marcados :free, com limite diário', noCard: true, why: 'Acesso a vários modelos abertos, inclusive de código', provider: 'openrouter' },
  { name: 'Mistral (La Plateforme, plano Experiment)', kinds: ['text', 'code'], url: 'https://console.mistral.ai/api-keys', free: 'plano Experiment gratuito (pede telefone)', noCard: true, why: 'Bom em português; Codestral para código', provider: 'mistral' },
  { name: 'Cloudflare Workers AI', kinds: ['text', 'code'], url: 'https://dash.cloudflare.com/', free: 'cota diária gratuita da sua conta Cloudflare', noCard: true, why: 'Já ligado ao bot, sem chave extra', provider: 'workers-ai' },
  { name: 'Pollinations', kinds: ['image', 'text'], url: 'https://enter.pollinations.ai', free: 'nível gratuito com chave própria', noCard: true, why: 'Imagem rápida (Flux)', provider: 'pollinations' },
  { name: 'Hugging Face Inference', kinds: ['text', 'image', 'video'], url: 'https://huggingface.co/settings/tokens', free: 'créditos gratuitos mensais pequenos', noCard: true, why: 'Muitos modelos de imagem e vídeo; pode ser lento', provider: 'huggingface' },
];
