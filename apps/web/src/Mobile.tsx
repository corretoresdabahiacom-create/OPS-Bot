import { useEffect, useState } from 'react';
import { api } from './api';
import { Card } from './Admin';

const b64uToBytes = (s: string) => { const p = (s + '='.repeat((4 - (s.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'); return Uint8Array.from(atob(p), (c) => c.charCodeAt(0)); };
const btn = 'px-2 py-1 rounded border font-mono text-[11px] hover:brightness-125';

/** Avisos no celular do próprio bot (sem dados no aviso): "há algo esperando sua aprovação". */
export function Mobile() {
  const [devices, setDevices] = useState<number | null>(null); const [msg, setMsg] = useState<{ ok: boolean; t: string } | null>(null); const [busy, setBusy] = useState(false);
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
  return (
    <Card title="AVISOS NO CELULAR (DO PRÓPRIO BOT)" className="lg:col-span-2">
      <p className="font-mono text-[11px] text-slate-500 mb-3">Serve para o bot te avisar no celular quando alguma etapa, de qualquer app, estiver esperando a sua aprovação. Não é de nenhum projeto: é do próprio bot. o alerta não leva nenhum dado, só “há algo aguardando”. Aprovar exige abrir o painel e passar pelo login + MFA. No iPhone, adicione o painel à Tela de Início antes de ativar.</p>
      <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
        <span className="text-slate-400">Aparelhos avisados: <b className="text-white">{devices ?? '—'}</b></span>
        {supported ? <button disabled={busy} onClick={() => void enable()} className={`${btn} border-neon/40 text-neon`}>Ativar avisos neste aparelho</button> : <span className="text-warn">Este navegador não suporta avisos push.</span>}
        {!!devices && <button disabled={busy} onClick={() => void off()} className={`${btn} border-warn/50 text-warn`}>Desconectar todos</button>}
      </div>
      {msg && <p role="status" className={`mt-3 font-mono text-xs ${msg.ok ? 'text-acid' : 'text-alert'}`}>{msg.ok ? '✓' : '✕'} {msg.t}</p>}
    </Card>
  );
}
