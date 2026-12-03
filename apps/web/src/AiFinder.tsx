import { useEffect, useState } from 'react';
import { api } from './api';

type Kind = 'text' | 'code' | 'saas' | 'image' | 'video';
interface Found { name: string; kinds: Kind[]; url: string; free: string; noCard: boolean; why: string; provider: string | null }
interface Rank { at?: number; source?: 'web' | 'base'; found?: Found[]; note?: string; auto: boolean; current: Record<Kind, string[]>; labels: Record<Kind, string> }
const NAME: Record<string, string> = { anthropic: 'Claude', gemini: 'Gemini', 'workers-ai': 'Workers AI', groq: 'Groq', openrouter: 'OpenRouter', deepseek: 'DeepSeek', openai: 'OpenAI', mistral: 'Mistral', huggingface: 'Hugging Face', pollinations: 'Pollinations', segmind: 'Segmind' };

/** "Buscar IA": o bot procura na internet IAs com chave grátis e sem cartão, e mostra a ordem que o chat usa em cada tipo de tarefa. */
export function AiFinder({ kinds }: { kinds: Kind[] }) {
  const [r, setR] = useState<Rank | null>(null); const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  useEffect(() => { void api<Rank>('/api/ai/rank').then(setR).catch((e: Error) => setErr(e.message)); }, []);
  const search = async () => { setBusy(true); setErr(''); try { setR(await api<Rank>('/api/ai/discover', 'POST')); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  const auto = async (v: boolean) => { try { await api('/api/ai/auto', 'POST', { auto: v }); setR((x) => (x ? { ...x, auto: v } : x)); } catch (e) { setErr((e as Error).message); } };
  const found = (r?.found ?? []).filter((f) => f.kinds.some((k) => kinds.includes(k)));
  return (
    <div className="mt-4 pt-3 border-t border-white/10 font-mono text-xs space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={busy} onClick={() => void search()} className="px-4 py-2 rounded-lg border-2 border-neon text-neon bg-neon/10 font-bold disabled:opacity-50">{busy ? 'Buscando na internet…' : '🔎 Buscar IA'}</button>
        {r && <label className="flex items-center gap-2 text-slate-300"><input type="checkbox" checked={r.auto} onChange={(e) => void auto(e.target.checked)} /> Escolher a melhor IA para cada tarefa no chat</label>}
      </div>
      <p className="text-[11px] text-slate-500">Procura IAs com chave gratuita e sem cartão de crédito{kinds.includes('image') ? ' para imagem e vídeo' : ' para texto, programação e SaaS'}. Usa o Gemini com busca Google (grátis); sem Gemini, mostra a lista base do bot. Confira no site antes de cadastrar: limites gratuitos mudam.</p>
      {err && <p role="alert" className="text-alert">✕ {err}</p>}
      {r?.note && <p className="text-warn">⚠ {r.note}</p>}
      {r && <div className="grid sm:grid-cols-2 gap-2">{kinds.map((k) => <div key={k} className="rounded-lg border border-white/10 p-2"><div className="text-slate-500">ORDEM NO CHAT · {r.labels[k]?.toUpperCase()}</div><div className="text-slate-200 mt-1">{(r.current[k] ?? []).map((p) => NAME[p] ?? p).join(' → ')}</div></div>)}</div>}
      {r?.at && <p className="text-[11px] text-slate-500">Última busca: {new Date(r.at).toLocaleString('pt-BR')} · {r.source === 'web' ? 'internet (Gemini + Google)' : 'lista base'}</p>}
      {found.length > 0 && <ul className="space-y-1.5">{found.map((f) => (
        <li key={f.name + f.url} className="rounded-lg border border-white/5 p-2">
          <div className="flex flex-wrap items-center justify-between gap-2"><a href={f.url} target="_blank" rel="noreferrer noopener" className="text-neon underline-offset-2 hover:underline">{f.name}</a>
            <span className={f.provider ? 'text-acid' : 'text-slate-500'}>{f.provider ? '✓ o bot já sabe usar: cole a chave aqui em Configurações' : 'o bot ainda não usa esta: só referência'}</span></div>
          <div className="text-slate-400">{f.kinds.map((k) => r?.labels[k] ?? k).join(', ')} · {f.free} · sem cartão</div>
          {f.why && <div className="text-slate-500">{f.why}</div>}
        </li>))}</ul>}
    </div>);
}
