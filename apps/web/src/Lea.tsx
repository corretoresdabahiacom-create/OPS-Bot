import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { Card } from './Admin';

interface Dev { id: string; label: string; roots: string[]; paused?: boolean; revoked?: boolean; lastSeen: number; online: boolean; host?: string }
interface BSess { id: string; label: string; domains: string[]; expiresAt: number; expired: boolean; status?: string }

const btn = 'px-3 py-2 rounded border font-mono text-xs hover:brightness-125';

/** Executor local (LEA) real: pareamento, dispositivos, pausa/revogação, hashes do script/política e validador. */
export function Lea() {
  const [devs, setDevs] = useState<Dev[] | null>(null); const [sha, setSha] = useState<{ s: string; p: string } | null>(null); const [err, setErr] = useState(''); const [ask, setAsk] = useState('');
  const [label, setLabel] = useState('Meu PC'); const [roots, setRoots] = useState('C:\\Projetos'); const [code, setCode] = useState<{ code: string; expiresInSec: number } | null>(null);
  const [exe, setExe] = useState('git'); const [args, setArgs] = useState('status'); const [cwd, setCwd] = useState('C:\\Projetos\\app'); const [root, setRoot] = useState('C:\\Projetos');
  const [res, setRes] = useState<{ ok: boolean; reasons: string[] } | null>(null);
  const load = useCallback(async () => { try { const r = await api<{ devices: Dev[]; scriptSha: string; policySha: string }>('/api/lea/devices'); setDevs(r.devices.filter((d) => !d.revoked)); setSha({ s: r.scriptSha, p: r.policySha }); setErr(''); } catch (e) { setErr((e as Error).message); } }, []);
  useEffect(() => { void load(); const i = setInterval(load, 10000); return () => clearInterval(i); }, [load]);
  const act = async (fn: () => Promise<unknown>) => { setErr(''); try { await fn(); await load(); } catch (e) { setErr((e as Error).message); } };
  const pair = () => act(async () => setCode(await api('/api/lea/pair', 'POST', { label, roots: roots.split(/[\n;]+/).map((s) => s.trim()).filter(Boolean) })));
  const check = () => act(async () => setRes(await api('/api/lea/validate', 'POST', { executable: exe, args: args.split(/\s+/).filter(Boolean), cwd, allowedRoots: [root] })));
  return (
    <div className="grid lg:grid-cols-2 gap-5">
      <Card title="EXECUTOR LOCAL · LEA (WINDOWS / POWERSHELL)">
        {err && <p role="alert" className="text-alert font-mono text-xs mb-3">✕ {err}</p>}
        {!devs ? <p aria-busy="true" className="text-slate-500 font-mono text-sm">Carregando…</p> : !devs.length ? <p className="text-slate-500 font-mono text-sm">Nenhum PC pareado. Gere um código ao lado e rode o instalador.</p> : (
          <ul className="space-y-3">{devs.map((d) => (
            <li key={d.id} className="rounded-lg border border-white/10 p-3 font-mono text-xs">
              <div className="flex items-center justify-between"><b className="text-white">{d.label}</b><span className={d.paused ? 'text-warn' : d.online ? 'text-acid' : 'text-slate-500'}>{d.paused ? 'pausado' : d.online ? '● online' : '○ offline'}</span></div>
              <div className="text-slate-400 mt-1 break-all">Pastas: {d.roots.join(' · ')}</div>
              <div className="text-slate-600 mt-1">Visto: {d.lastSeen ? new Date(d.lastSeen).toLocaleString('pt-BR') : 'nunca'}</div>
              <div className="flex flex-wrap gap-2 mt-2">
                <button className={`${btn} border-warn/50 text-warn`} onClick={() => act(() => api(`/api/lea/devices/${d.id}`, 'POST', { paused: !d.paused }))}>{d.paused ? 'Retomar' : 'Pausar'}</button>
                {ask === d.id
                  ? <><span className="text-alert self-center">Revogar "{d.label}"? Não recebe mais comandos.</span><button className={`${btn} border-alert text-alert`} onClick={() => { setAsk(''); void act(() => api(`/api/lea/devices/${d.id}`, 'DELETE')); }}>Sim, revogar</button><button className={`${btn} border-white/20 text-slate-300`} onClick={() => setAsk('')}>Cancelar</button></>
                  : <button className={`${btn} border-alert/50 text-alert`} onClick={() => setAsk(d.id)}>Revogar</button>}
              </div>
            </li>))}</ul>)}
        {sha && <p className="mt-4 font-mono text-[11px] text-slate-500 break-all">Script SHA-256: {sha.s}<br />Política SHA-256: {sha.p}<br />Confira com <code>.\lea.ps1 selftest</code> no seu PC.</p>}
      </Card>
      <Card title="PAREAR NOVO PC">
        <div className="space-y-3 text-xs font-mono">
          <label className="flex flex-col gap-1">Nome do PC<input value={label} onChange={(e) => setLabel(e.target.value)} /></label>
          <label className="flex flex-col gap-1">Pastas de projetos permitidas (uma por linha)<textarea rows={3} value={roots} onChange={(e) => setRoots(e.target.value)} /></label>
          <button onClick={pair} className={`${btn} w-full py-3 border-neon/40 text-neon`}>GERAR CÓDIGO (10 min, uso único)</button>
          {code && <div role="status" className="rounded-lg border border-acid/40 p-3"><div className="text-slate-400">No PowerShell, na pasta do <code>lea.ps1</code>:</div><div className="text-acid text-lg tracking-widest my-1">{code.code}</div><code className="block text-slate-300 break-all">.\lea.ps1 pair {code.code}</code><div className="text-slate-500 mt-1">Depois: <code>.\lea.ps1 run</code>. O LEA recusa tudo quando o sistema não está Ativo e só age dentro das pastas acima.</div></div>}
        </div>
      </Card>
      <Card title="VALIDADOR DE COMANDOS (mesma política do LEA)">
        <div className="space-y-3 text-xs font-mono">
          <label className="flex flex-col gap-1">Executável<input value={exe} onChange={(e) => setExe(e.target.value)} /></label>
          <label className="flex flex-col gap-1">Argumentos<input value={args} onChange={(e) => setArgs(e.target.value)} /></label>
          <label className="flex flex-col gap-1">Diretório<input value={cwd} onChange={(e) => setCwd(e.target.value)} /></label>
          <label className="flex flex-col gap-1">Raiz autorizada<input value={root} onChange={(e) => setRoot(e.target.value)} /></label>
          <button onClick={check} className={`${btn} w-full py-3 border-plasma/40 text-plasma`}>VALIDAR</button>
          {res && (res.ok ? <p className="text-acid">✓ permitido (execução ainda exige aprovação vinculada)</p> : <ul className="text-alert space-y-1">{res.reasons.map((r) => <li key={r}>✕ {r}</li>)}</ul>)}
        </div>
      </Card>
      <LoginAssistido />
    </div>
  );
}

/** Login assistido: você entra no site NO SEU PC; só cookies dos domínios concedidos sobem, cifrados, e expiram. */
function LoginAssistido() {
  const [list, setList] = useState<BSess[]>([]); const [label, setLabel] = useState('Meu GitHub'); const [domains, setDomains] = useState('github.com'); const [days, setDays] = useState(7);
  const [grant, setGrant] = useState<{ code: string; domains: string[] } | null>(null); const [err, setErr] = useState('');
  const load = useCallback(async () => { try { setList(await api<BSess[]>('/api/browser/sessions')); } catch (e) { setErr((e as Error).message); } }, []);
  useEffect(() => { void load(); }, [load]);
  const create = async () => { setErr(''); try { setGrant(await api('/api/browser/grants', 'POST', { label, domains: domains.split(/[\s,;]+/).filter(Boolean), days })); } catch (e) { setErr((e as Error).message); } };
  const revoke = async (id: string) => { try { await api(`/api/browser/sessions/${id}`, 'DELETE'); await load(); } catch (e) { setErr((e as Error).message); } };
  return (
    <Card title="NAVEGADOR AUTÔNOMO · LOGIN ASSISTIDO">
      <div className="space-y-3 text-xs font-mono">
        <p className="text-slate-400">Você faz o login no seu PC (a senha e o MFA nunca passam pelo bot). Só os cookies dos domínios abaixo sobem, cifrados no cofre, e valem por poucos dias. Uso apenas com repositórios privados.</p>
        <label className="flex flex-col gap-1">Nome<input value={label} onChange={(e) => setLabel(e.target.value)} /></label>
        <label className="flex flex-col gap-1">Domínios (até 4)<input value={domains} onChange={(e) => setDomains(e.target.value)} /></label>
        <label className="flex flex-col gap-1">Validade (dias, 1–14)<input type="number" min={1} max={14} value={days} onChange={(e) => setDays(Number(e.target.value))} /></label>
        <button onClick={create} className={`${btn} w-full py-3 border-neon/40 text-neon`}>AUTORIZAR LOGIN (15 min)</button>
        {err && <p role="alert" className="text-alert">✕ {err}</p>}
        {grant && <div role="status" className="rounded-lg border border-acid/40 p-3"><div className="text-acid text-lg tracking-widest">{grant.code}</div><code className="block text-slate-300 break-all">node lea/login.mjs {grant.code} https://github.com/login {location.origin}</code><div className="text-slate-500 mt-1">Abre um navegador no seu PC; faça o login normalmente e feche.</div></div>}
        <ul className="space-y-2">{list.map((s) => (
          <li key={s.id} className="flex items-center justify-between border-t border-white/5 pt-2"><span>{s.label} <span className="text-slate-500">({s.domains.join(', ')})</span> <span className={s.expired || s.status === 'revoked' ? 'text-alert' : 'text-acid'}>{s.status === 'revoked' ? 'revogada' : s.expired ? 'expirada' : `até ${new Date(s.expiresAt).toLocaleDateString('pt-BR')}`}</span></span>
            {s.status !== 'revoked' && <button className={`${btn} border-alert/50 text-alert`} onClick={() => revoke(s.id)}>Revogar</button>}</li>))}</ul>
      </div>
    </Card>
  );
}
