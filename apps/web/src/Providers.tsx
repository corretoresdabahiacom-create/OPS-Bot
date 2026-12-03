import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { Card } from './Admin';
import { AiFinder } from './AiFinder';

interface Status { compat?: { label: string; host: string } | null; chain: string[]; writeProviders: string[]; models: Record<string, string>; providers: { id: string; connected: boolean; inChain: boolean; pausedUntil: number }[]; last: { provider: string; at: number; attempts: string[] } | null }
const LABEL: Record<string, string> = { compat: 'Outra IA compatível (formato OpenAI)', anthropic: 'Claude (Anthropic)', gemini: 'Google Gemini', 'workers-ai': 'Cloudflare Workers AI', groq: 'Groq', openrouter: 'OpenRouter', deepseek: 'DeepSeek', openai: 'OpenAI (ChatGPT)', mistral: 'Mistral', huggingface: 'Hugging Face', pollinations: 'Pollinations (gratuito)' };
const HELP: Record<string, string> = {
  anthropic: 'console.anthropic.com → API Keys (começa com sk-ant-)', gemini: 'aistudio.google.com → Get API key — tem nível gratuito (começa com AIza)', groq: 'console.groq.com → API Keys — gratuito (começa com gsk_)', openrouter: 'openrouter.ai → Keys — tem modelos gratuitos (começa com sk-or-)', deepseek: 'platform.deepseek.com → API keys (começa com sk-)',
  'workers-ai': 'Sem chave: usa a cota gratuita diária da sua conta Cloudflare.', openai: 'platform.openai.com → API keys (pago; começa com sk-)', mistral: 'console.mistral.ai → API Keys — tem nível gratuito', huggingface: 'huggingface.co → Settings → Access Tokens — gratuito, mas lento/instável (começa com hf_)',
  pollinations: 'Sem chave: serviço público gratuito (pollinations.ai). Pode ficar instável em horários de pico.',
  compat: 'Qualquer IA no formato OpenAI (a maioria das novas: Cerebras, Together, SambaNova, NVIDIA, GitHub Models…). Informe o endereço da API (termina em /v1), a chave e o modelo; o bot confere em /models antes de guardar.',
};
const NOKEY = new Set(['workers-ai', 'pollinations']);
const btn = 'px-2 py-1 rounded border font-mono text-[11px] hover:brightness-125';

/** IA em cadeia: Claude primeiro; sem crédito/limite, cai para o próximo. Chaves vão direto ao cofre (cifradas) e nunca voltam. */
export function Providers() {
  const [s, setS] = useState<Status | null>(null); const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null); const [keys, setKeys] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false); const [cx, setCx] = useState({ label: '', baseUrl: '', model: '' });
  const load = useCallback(async () => { try { setS(await api<Status>('/api/llm/status')); } catch (e) { setMsg({ ok: false, t: (e as Error).message }); } }, []);
  useEffect(() => { void load(); }, [load]);
  const act = async (fn: () => Promise<unknown>, ok: string) => { setBusy(true); setMsg(null); try { await fn(); setMsg({ ok: true, t: ok }); } catch (e) { setMsg({ ok: false, t: (e as Error).message }); } setBusy(false); await load(); };
  const save = (llm: unknown, ok: string) => act(() => api('/api/policy', 'POST', { llm }), ok);
  if (!s) return <Card title="IA EM CADEIA"><p className="font-mono text-xs text-slate-500">{msg ? msg.t : 'Carregando…'}</p></Card>;
  const move = (i: number, d: number) => { const c = [...s.chain]; const j = i + d; if (j < 0 || j >= c.length) return; [c[i], c[j]] = [c[j]!, c[i]!]; void save({ chain: c }, 'Ordem atualizada.'); };
  const toggle = (id: string, on: boolean) => save({ chain: on ? [...s.chain, id] : s.chain.filter((x) => x !== id) }, on ? 'Provedor ligado.' : 'Provedor desligado.');
  const writes = (id: string, on: boolean) => save({ writeProviders: on ? [...s.writeProviders, id] : s.writeProviders.filter((x) => x !== id) }, on ? 'Escrita liberada (ainda exige sua aprovação).' : 'Escrita bloqueada para este provedor.');
  const order = [...s.chain, ...s.providers.map((p) => p.id).filter((id) => !s.chain.includes(id))];
  return (
    <Card title="IA EM CADEIA · A MELHOR PARA CADA TAREFA" className="lg:col-span-2">
      <p className="font-mono text-[11px] text-slate-500 mb-3">Se o Claude ficar sem crédito ou limite, o bot tenta o próximo da lista automaticamente. Chaves entram só aqui (nunca no chat), são cifradas e não voltam ao navegador. Camadas gratuitas podem usar suas mensagens para treino; segredos são removidos antes do envio. Provedores sem a marca “escrita” só propõem leitura.</p>
      {s.last && <p className="font-mono text-[11px] text-slate-400 mb-3">Último a responder: <b className="text-neon">{LABEL[s.last.provider] ?? s.last.provider}</b> · {new Date(s.last.at).toLocaleString('pt-BR')}</p>}
      <ul className="space-y-3">{order.map((id, i) => { const p = s.providers.find((x) => x.id === id)!; const on = s.chain.includes(id); const paused = p.pausedUntil > Date.now();
        return (
          <li key={id} className="rounded-lg border border-white/10 p-3 font-mono text-xs">
            <div className="flex flex-wrap items-center gap-2 justify-between">
              <div><b className={on ? 'text-white' : 'text-slate-500'}>{on ? `${i + 1}. ` : ''}{LABEL[id] ?? id}</b> <span className={p.connected ? 'text-acid' : 'text-slate-500'}>{p.connected ? '● conectado' : '○ não conectado'}</span>{paused && <span className="text-warn"> · em pausa</span>}</div>
              <div className="flex flex-wrap gap-1">
                {on && <><button disabled={busy || i === 0} onClick={() => move(i, -1)} className={`${btn} border-white/20`} aria-label="Subir">↑</button><button disabled={busy || i === s.chain.length - 1} onClick={() => move(i, 1)} className={`${btn} border-white/20`} aria-label="Descer">↓</button></>}
                <button disabled={busy} onClick={() => toggle(id, !on)} className={`${btn} ${on ? 'border-warn/50 text-warn' : 'border-neon/40 text-neon'}`}>{on ? 'Desligar' : 'Ligar'}</button>
              </div>
            </div>
            <label className="flex items-center gap-2 mt-2 text-slate-400"><input type="checkbox" checked={s.writeProviders.includes(id)} onChange={(e) => void writes(id, e.target.checked)} /> pode propor ações de escrita (ainda exigem sua aprovação)</label>
            {id === 'compat' && <div className="grid sm:grid-cols-3 gap-2 mt-2">
              {s.compat && <div className="sm:col-span-3 text-acid">Conectada: {s.compat.label} ({s.compat.host})</div>}
              <input aria-label="Nome da IA" placeholder="Nome (ex.: Cerebras)" value={cx.label} onChange={(e) => setCx({ ...cx, label: e.target.value })} />
              <input aria-label="Endereço da API" placeholder="https://api.exemplo.com/v1" value={cx.baseUrl} onChange={(e) => setCx({ ...cx, baseUrl: e.target.value })} />
              <input aria-label="Modelo" placeholder="modelo (vazio = o bot escolhe)" value={cx.model} onChange={(e) => setCx({ ...cx, model: e.target.value })} />
            </div>}
            {!NOKEY.has(id) && (
              <div className="flex flex-wrap gap-2 mt-2">
                <input type="password" autoComplete="off" placeholder={p.connected ? 'trocar chave…' : 'cole a chave aqui'} value={keys[id] ?? ''} onChange={(e) => setKeys({ ...keys, [id]: e.target.value })} className="flex-1 min-w-[200px]" />
                <button disabled={busy || !(keys[id] ?? '').trim()} onClick={() => void act(async () => { await api(`/api/connections/${id}`, 'POST', id === 'compat' ? { token: keys[id], label: cx.label || undefined, baseUrl: cx.baseUrl, model: cx.model || undefined } : { token: keys[id], label: LABEL[id] }); setKeys({ ...keys, [id]: '' }); if (id === 'compat') setCx({ label: '', baseUrl: '', model: '' }); }, 'Chave validada e guardada (cifrada).')} className={`${btn} border-neon/40 text-neon`}>Conectar</button>
              </div>)}
            <div className="text-slate-600 mt-1">{HELP[id]}</div>
            {id !== 'anthropic' && id !== 'compat' && <label className="flex items-center gap-2 mt-2 text-slate-400">Modelo<input defaultValue={s.models[id]} onBlur={(e) => e.target.value !== s.models[id] && void save({ models: { [id]: e.target.value.trim() } }, 'Modelo atualizado.')} className="flex-1" /></label>}
          </li>); })}</ul>
      {msg && <p role="status" className={`mt-3 font-mono text-xs ${msg.ok ? 'text-acid' : 'text-alert'}`}>{msg.ok ? '✓' : '✕'} {msg.t}</p>}
    <AiFinder kinds={['text', 'code', 'saas']} />
    </Card>
  );
}
