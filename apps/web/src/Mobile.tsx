import { useEffect, useState } from 'react';
import { api } from './api';
import { Card } from './Admin';

const b64uToBytes = (s: string) => { const p = (s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(p), (c) => c.charCodeAt(0)); };
const btn = 'px-2 py-1 rounded border font-mono text-[11px] hover:brightness-125';

/** Avisos no celular (sem dados no aviso) + criação de projeto Supabase (14.3 / 14.4). */
export function Mobile() {
  const [devices, setDevices] = useState<number | null>(null); const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null); const [busy, setBusy] = useState(false);
  const [name, setName] = useState(''); const [region, setRegion] = useState('sa-east-1'); const [sure, setSure] = useState(false);
  const supported = typeof Notification !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window;
  useEffect(() => { api<{ devices: number }>('/api/push/key').then((k) => setDevices(k.devices)).catch(() => undefined); }, []);
  const run = async (fn: () => Promise<string>) => { setBusy(true); setMsg(null); try { setMsg({ ok: true, t: await fn() }); } catch (e) { setMsg({ ok: false, t: (e as Error).message }); } setBusy(false); };
  const enable = () => run(async () => {
    if ((await Notification.requestPermission()) !== 'granted') throw new Error('Permissão de notificação negada neste aparelho.');
    const { publicKey } = await api<{ publicKey: string }>('/api/push/key');
    const reg = await navigator.serviceWorker.register('/sw.js'); await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64uToBytes(publicKey) }));
    const r = await api<{ devices: number }>('/api/push/subscribe', 'POST', { endpoint: sub.endpoint }); setDevices(r.devices);
    return 'Avisos ativados neste aparelho.';
  });
  const off = () => run(async () => { await api('/api/push/subscribe', 'DELETE'); setDevices(0); return 'Todos os aparelhos desconectados.'; });
  const create = () => run(async () => { const r = await api<{ ref: string; account: string }>('/api/supabase/projects', 'POST', { name: name.trim(), region, confirm: true }); setSure(false); setName(''); return `Projeto criado (${r.ref}) na conta ${r.account}. A senha do banco ficou só no cofre.`; });
  return (
    <Card title="CELULAR E NOVOS PROJETOS" className="lg:col-span-2">
      <p className="font-mono text-[11px] text-slate-500 mb-3">Aviso no celular: o alerta não leva nenhum dado, só “há algo aguardando”. Aprovar exige abrir o painel e passar pelo login + MFA. No iPhone, adicione o painel à Tela de Início antes de ativar.</p>
      <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
        <span className="text-slate-400">Aparelhos avisados: <b className="text-white">{devices ?? '—'}</b></span>
        {supported ? <button disabled={busy} onClick={() => void enable()} className={`${btn} border-neon/40 text-neon`}>Ativar avisos neste aparelho</button> : <span className="text-warn">Este navegador não suporta avisos push.</span>}
        {!!devices && <button disabled={busy} onClick={() => void off()} className={`${btn} border-warn/50 text-warn`}>Desconectar todos</button>}
      </div>
      <div className="mt-4 pt-3 border-t border-white/10 font-mono text-xs">
        <div className="text-slate-400 mb-2">Criar projeto Supabase (usa uma vaga da conta; recusa se estiver no limite)</div>
        <div className="flex flex-wrap gap-2">
          <input placeholder="nome do projeto" value={name} onChange={(e) => { setName(e.target.value); setSure(false); }} className="flex-1 min-w-[180px]" />
          <input value={region} onChange={(e) => setRegion(e.target.value)} className="w-28" aria-label="Região" />
          {!sure ? <button disabled={busy || name.trim().length < 3} onClick={() => setSure(true)} className={`${btn} border-neon/40 text-neon`}>Criar…</button>
            : <><button disabled={busy} onClick={() => void create()} className={`${btn} border-alert/60 text-alert`}>Confirmar criação de “{name.trim()}”</button><button onClick={() => setSure(false)} className={`${btn} border-white/20`}>Cancelar</button></>}
        </div>
      </div>
      {msg && <p role="status" className={`mt-3 font-mono text-xs ${msg.ok ? 'text-acid' : 'text-alert'}`}>{msg.ok ? '✓' : '✕'} {msg.t}</p>}
    </Card>
  );
}
