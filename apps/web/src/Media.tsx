import { useEffect, useState } from 'react';
import { api, apiBlobPost } from './api';
import { Card } from './Admin';
import { AiFinder } from './AiFinder';

interface Status { image: { id: string; connected: boolean }[]; video: { id: string; connected: boolean }[] }
const LABEL: Record<string, string> = { pollinations: 'Pollinations (grátis, com chave)', huggingface: 'Hugging Face', segmind: 'Segmind (pago)' };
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
  const [pk, setPk] = useState(''); const [pkMsg, setPkMsg] = useState('');
  const reload = () => api<Status>('/api/media/status').then(setSt).catch((e) => setErr((e as Error).message));
  const savePk = async () => { setPkMsg(''); try { await api('/api/connections/pollinations', 'POST', { token: pk }); setPk(''); setPkMsg('✓ Chave guardada cifrada no cofre.'); await reload(); } catch (e) { setPkMsg('✕ ' + (e as Error).message); } };
  useEffect(() => { api<Status>('/api/media/status').then(setSt).catch((e) => setErr((e as Error).message)); }, []);
  const options = st ? st[kind] : [];
  const pollNeedsKey = kind === 'image' && st?.image.some((o) => o.id === 'pollinations' && !o.connected);
  useEffect(() => { const ok = options.find((o) => o.connected); if (options.length && !options.some((o) => o.id === provider && o.connected)) setProvider((ok ?? options[0]!).id); }, [kind, options, provider]);
  const generate = async () => {
    setBusy(true); setErr(''); if (url) URL.revokeObjectURL(url); setUrl(null);
    try { setUrl(await apiBlobPost(`/api/media/${kind}`, { prompt, provider })); }
    catch (e) { setErr((e as Error).message); }
    setBusy(false);
  };
  return (
    <Card title="GERAR IMAGEM E VÍDEO" className="lg:col-span-2">
      <p className="font-mono text-[11px] text-acid mb-2">No Chat (geral ou de um projeto), peça "gere uma imagem de…" ou "crie um vídeo de…": o bot reconhece o pedido, escolhe o melhor provedor conectado e mostra o resultado na conversa.</p>
      <p className="font-mono text-[11px] text-slate-500 mb-3">Pollinations tem nível gratuito, mas agora exige chave própria (cadastro grátis em enter.pollinations.ai, chave sk_…): cole abaixo. Hugging Face (gratuito, pode ser lento) e Segmind (pago) pedem a chave em Configurações → IA em cadeia. Limite: 40 gerações por dia.</p>
      <div className="flex flex-wrap gap-2 font-mono text-xs mb-2">
        {(['image', 'video'] as const).map((k) => <button key={k} onClick={() => setKind(k)} className={`${btn} ${kind === k ? 'border-neon text-neon' : 'border-white/20 text-slate-400'}`}>{k === 'image' ? 'Imagem' : 'Vídeo'}</button>)}
        <select value={provider} onChange={(e) => setProvider(e.target.value)} className="font-mono text-xs">
          {options.map((o) => <option key={o.id} value={o.id} disabled={!o.connected}>{LABEL[o.id] ?? o.id}{o.connected ? '' : ' (sem conexão)'}</option>)}
        </select>
      </div>
      {pollNeedsKey && (
        <div className="flex flex-wrap gap-2 mb-2 font-mono text-xs">
          <input type="password" autoComplete="off" value={pk} onChange={(e) => setPk(e.target.value)} placeholder="Chave Pollinations (sk_…)" className="flex-1 min-w-48 font-mono text-xs" />
          <button disabled={pk.length < 20} onClick={() => void savePk()} className={`${btn} border-neon text-neon`}>Conectar</button>
          {pkMsg && <span className="text-slate-400">{pkMsg}</span>}
        </div>
      )}
      <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Descreva o que quer gerar…" rows={2} className="w-full font-mono text-xs" />
      <button disabled={busy || !prompt.trim()} onClick={() => void generate()} className={`${btn} border-acid/40 text-acid mt-2`}>{busy ? 'Gerando…' : `Gerar ${kind === 'image' ? 'imagem' : 'vídeo'}`}</button>
      {err && <p role="alert" className="font-mono text-xs text-alert mt-2">✕ {err}</p>}
      {url && (kind === 'image' ? <img src={url} alt="Gerada" className="mt-3 max-w-full rounded border border-white/10" /> : <video src={url} controls className="mt-3 max-w-full rounded border border-white/10" />)}
    <AiFinder kinds={['image', 'video']} />
    </Card>
  );
}
