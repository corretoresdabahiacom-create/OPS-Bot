import { useEffect, useState } from 'react';
import { api, apiBlobPost } from './api';
import { Card } from './Admin';

interface Status { image: { id: string; connected: boolean }[]; video: { id: string; connected: boolean }[] }
const LABEL: Record<string, string> = { pollinations: 'Pollinations (grátis)', huggingface: 'Hugging Face', segmind: 'Segmind (pago)' };
const btn = 'px-3 py-2 rounded border font-mono text-xs hover:brightness-125 disabled:opacity-40';

/** Gera imagem/vídeo sob demanda (limite de 40/dia). Nada roda sozinho: é sempre você quem pede, aqui. */
export function Media() {
  const [st, setSt] = useState<Status | null>(null);
  const [kind, setKind] = useState<'image' | 'video'>('image');
  const [provider, setProvider] = useState('pollinations');
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState('');
  useEffect(() => { api<Status>('/api/media/status').then(setSt).catch((e) => setErr((e as Error).message)); }, []);
  const options = st ? st[kind] : [];
  useEffect(() => { if (options.length && !options.some((o) => o.id === provider)) setProvider(options[0]!.id); }, [kind, options, provider]);
  const generate = async () => {
    setBusy(true); setErr(''); if (url) URL.revokeObjectURL(url); setUrl(null);
    try { setUrl(await apiBlobPost(`/api/media/${kind}`, { prompt, provider })); }
    catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  return (
    <Card title="GERAR IMAGEM E VÍDEO" className="lg:col-span-2">
      <p className="font-mono text-[11px] text-slate-500 mb-3">Pollinations é gratuito e sem chave. Hugging Face (gratuito, pode ser lento/instável) e Segmind (pago, cobrado por geração) pedem sua própria chave em Configurações → IA em cadeia. Limite: 40 gerações por dia.</p>
      <div className="flex flex-wrap gap-2 font-mono text-xs mb-2">
        {(['image', 'video'] as const).map((k) => <button key={k} onClick={() => setKind(k)} className={`${btn} ${kind === k ? 'border-neon text-neon' : 'border-white/20 text-slate-400'}`}>{k === 'image' ? 'Imagem' : 'Vídeo'}</button>)}
        <select value={provider} onChange={(e) => setProvider(e.target.value)} className="font-mono text-xs">
          {options.map((o) => <option key={o.id} value={o.id} disabled={!o.connected && o.id !== 'pollinations'}>{LABEL[o.id] ?? o.id}{o.connected || o.id === 'pollinations' ? '' : ' (sem conexão)'}</option>)}
        </select>
      </div>
      <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Descreva o que quer gerar…" rows={2} className="w-full font-mono text-xs" />
      <button disabled={busy || !prompt.trim()} onClick={() => void generate()} className={`${btn} border-acid/40 text-acid mt-2`}>{busy ? 'Gerando…' : `Gerar ${kind === 'image' ? 'imagem' : 'vídeo'}`}</button>
      {err && <p role="alert" className="font-mono text-xs text-alert mt-2">✕ {err}</p>}
      {url && (kind === 'image' ? <img src={url} alt="Gerada" className="mt-3 max-w-full rounded border border-white/10" /> : <video src={url} controls className="mt-3 max-w-full rounded border border-white/10" />)}
    </Card>
  );
}
