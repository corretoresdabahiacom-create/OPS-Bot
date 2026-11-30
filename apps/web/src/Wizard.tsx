import { useEffect, useState } from 'react';
import type { MigrationStatus, ProviderConnection, SupabaseAccount, SupabaseProjectInfo } from '@uob/contracts';
import { api } from './api';

const STATE_STYLE: Record<string, string> = { applied: 'text-acid border-acid/40', adopted: 'text-neon border-neon/40', pending: 'text-amber-300 border-amber-300/40', diverged: 'text-alert border-alert/40' };
const STATE_LABEL: Record<string, string> = { applied: 'aplicada', adopted: 'adotada', pending: 'pendente', diverged: 'divergente' };

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children: React.ReactNode }) {
  return (
    <section className={`glass rounded-2xl p-5 border ${done ? 'border-acid/30' : 'border-white/5'}`}>
      <h2 className="font-display text-xs tracking-[.25em] mb-3 flex items-center gap-3">
        <span className={`w-6 h-6 rounded-full grid place-items-center text-[11px] ${done ? 'bg-acid/20 text-acid' : 'bg-white/5 text-slate-400'}`}>{done ? '✓' : n}</span>
        <span className={done ? 'text-acid' : 'text-neon/80'}>{title.toUpperCase()}</span>
      </h2>
      <div className="text-xs font-mono space-y-3">{children}</div>
    </section>
  );
}
const Link = ({ href, children }: { href: string; children: React.ReactNode }) => <a href={href} target="_blank" rel="noreferrer noopener" className="text-plasma underline">{children}</a>;

export default function Wizard() {
  const [accounts, setAccounts] = useState<SupabaseAccount[]>([]);
  const [conns, setConns] = useState<ProviderConnection[]>([]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sbForm, setSbForm] = useState({ label: '', token: '', projectLimit: 2 });
  const [accId, setAccId] = useState('');
  const [projects, setProjects] = useState<SupabaseProjectInfo[]>([]);
  const [ref, setRef] = useState('');
  const [mig, setMig] = useState<MigrationStatus[] | null>(null);
  const [gh, setGh] = useState({ token: '', repo: 'corretoresdabahiacom-create/OPS-Bot' });
  const [cf, setCf] = useState({ token: '' });

  const run = async (fn: () => Promise<void>, ok?: string) => {
    setBusy(true); setMsg(null);
    try { await fn(); if (ok) setMsg({ ok: true, text: ok }); } catch (e) { setMsg({ ok: false, text: (e as Error).message }); }
    setBusy(false);
  };
  const load = () => run(async () => { setAccounts(await api('/api/supabase/accounts')); setConns(await api('/api/connections')); });
  useEffect(() => { load(); }, []);
  const active = accounts.filter((a) => a.status === 'active');
  useEffect(() => { if (!accId && active[0]) setAccId(active[0].id); }, [accounts]);
  useEffect(() => { setProjects([]); setRef(''); setMig(null); if (accId) run(async () => setProjects(await api(`/api/supabase/accounts/${accId}/projects`))); }, [accId]);
  const checkMig = () => run(async () => setMig(await api(`/api/supabase/accounts/${accId}/migrations?ref=${ref}`)));
  useEffect(() => { setMig(null); if (accId && ref) checkMig(); }, [ref]);

  const gOk = conns.some((c) => c.provider === 'github' && c.status === 'active');
  const cOk = conns.some((c) => c.provider === 'cloudflare' && c.status === 'active');
  const pending = mig?.filter((m) => m.state === 'pending' || m.state === 'adopted').length ?? 0;
  const dbOk = mig !== null && mig.every((m) => m.state === 'applied');
  const [pub, setPub] = useState<{ phase: 'idle' | 'running' | 'done' | 'failed'; text: string; url?: string; dash?: string; logUrl?: string | null }>({ phase: 'idle', text: '' });
  const publish = async () => {
    setPub({ phase: 'running', text: 'Gravando secrets no GitHub e iniciando o deploy…' });
    try {
      const { since } = await api<{ since: number }>('/api/publish/start', 'POST');
      for (let i = 0; i < 90; i++) {
        await new Promise((r) => setTimeout(r, 4000));
        const st = await api<{ status: string; conclusion: string | null; url: string | null }>(`/api/publish/status?since=${since}`);
        setPub({ phase: 'running', text: `Deploy: ${st.status === 'none' ? 'aguardando início' : st.status}…`, logUrl: st.url });
        if (st.status === 'completed') {
          if (st.conclusion !== 'success') throw new Error(`O deploy terminou com "${st.conclusion}". Veja o log: ${st.url}`);
          const f = await api<{ url: string; dashboardUrl: string }>('/api/publish/finish', 'POST');
          setPub({ phase: 'done', text: 'Publicado e login liberado nesse endereço.', url: f.url, dash: f.dashboardUrl, logUrl: st.url });
          return;
        }
      }
      throw new Error('O deploy demorou demais; veja a aba Actions do GitHub.');
    } catch (e) { setPub({ phase: 'failed', text: (e as Error).message }); }
  };
  const total = 5, done = [active.length > 0, dbOk, gOk, cOk, pub.phase === 'done'].filter(Boolean).length;

  return (
    <div className="space-y-5">
      <section className="glass rounded-2xl p-5 flex items-center justify-between">
        <div><div className="font-display text-sm text-white">Assistente de Conexões</div>
          <div className="font-mono text-xs text-slate-400 mt-1">Você só cria as contas e autoriza as permissões. O bot valida, cifra e configura o resto.</div></div>
        <div className="font-mono text-xs text-neon">{done}/{total} concluídos</div>
      </section>
      {msg && <p className={`font-mono text-sm ${msg.ok ? 'text-acid' : 'text-alert'}`}>{msg.ok ? '✓' : '✕'} {msg.text}</p>}

      <Step n={1} done={active.length > 0} title="Supabase — conta e permissão">
        <ol className="list-decimal ml-4 space-y-1 text-slate-400">
          <li>Entre (ou crie conta) em <Link href="https://supabase.com/dashboard">supabase.com/dashboard</Link> com o e-mail do projeto.</li>
          <li>Abra <Link href="https://supabase.com/dashboard/account/tokens">Account → Access Tokens</Link> e clique em <b>Generate new token</b>.</li>
          <li>Cole o token abaixo. Ele é validado, cifrado e nunca volta ao navegador.</li>
        </ol>
        <div className="grid md:grid-cols-4 gap-3 items-end">
          <label className="flex flex-col gap-1">Nome<input value={sbForm.label} placeholder="Conta OPS Bot" onChange={(e) => setSbForm({ ...sbForm, label: e.target.value })} /></label>
          <label className="flex flex-col gap-1">Token (sbp_…)<input type="password" autoComplete="off" value={sbForm.token} onChange={(e) => setSbForm({ ...sbForm, token: e.target.value })} /></label>
          <label className="flex flex-col gap-1">Limite de projetos<input type="number" min={1} value={sbForm.projectLimit} onChange={(e) => setSbForm({ ...sbForm, projectLimit: Number(e.target.value) })} /></label>
          <button disabled={busy || !sbForm.label || !sbForm.token} onClick={() => run(async () => { await api('/api/supabase/accounts', 'POST', sbForm); setSbForm({ label: '', token: '', projectLimit: 2 }); await load(); }, 'Conta Supabase conectada.')} className="py-2.5 rounded-lg border border-plasma/40 text-plasma hover:bg-plasma/10 disabled:opacity-30">Validar e guardar</button>
        </div>
        {active.map((a) => <div key={a.id} className="text-slate-300">● {a.label} — {a.projectCount}/{a.projectLimit} projetos ativos</div>)}
      </Step>

      <Step n={2} done={dbOk} title="Banco de dados — o bot aplica as migrations">
        {!active.length ? <p className="text-slate-500">Conecte uma conta Supabase primeiro.</p> : <>
          <div className="grid md:grid-cols-3 gap-3 items-end">
            <label className="flex flex-col gap-1">Conta<select value={accId} onChange={(e) => setAccId(e.target.value)}>{active.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
            <label className="flex flex-col gap-1">Projeto<select value={ref} onChange={(e) => setRef(e.target.value)}><option value="">—</option>{projects.map((p) => <option key={p.ref} value={p.ref}>{p.name} · {p.status}</option>)}</select></label>
            <button disabled={busy || !ref} onClick={checkMig} className="py-2.5 rounded-lg border border-white/10 hover:border-neon/40 disabled:opacity-30">↻ Verificar</button>
          </div>
          {mig && <table className="w-full"><tbody>{mig.map((m) => <tr key={m.name} className="border-t border-white/5"><td className="py-1.5 text-white">{m.name}</td><td className="text-right"><span className={`px-2 py-0.5 rounded border text-[10px] ${STATE_STYLE[m.state]}`}>{STATE_LABEL[m.state]}</span></td></tr>)}</tbody></table>}
          {mig?.some((m) => m.state === 'diverged') && <p className="text-alert">Uma migration já aplicada foi alterada. Por segurança o bot não aplica nada até você revisar.</p>}
          {mig && pending > 0 && !mig.some((m) => m.state === 'diverged') &&
            <button disabled={busy} onClick={() => { if (confirm(`Aplicar ${pending} migration(s) no projeto selecionado? Cada uma roda em transação única.`)) run(async () => { await api(`/api/supabase/accounts/${accId}/migrations`, 'POST', { projectRef: ref }); await checkMig(); }, 'Migrations aplicadas e verificadas.'); }} className="px-5 py-2.5 rounded-lg border border-acid/40 text-acid hover:bg-acid/10">Aplicar {pending} pendente(s)</button>}
          {dbOk && <p className="text-acid">Banco pronto. Falta só criar sua organização no primeiro login (com MFA).</p>}
        </>}
      </Step>

      <Step n={3} done={gOk} title="GitHub — conta e permissão">
        <ol className="list-decimal ml-4 space-y-1 text-slate-400">
          <li>Abra <Link href="https://github.com/settings/personal-access-tokens/new">Fine-grained token</Link> (recomendado, não o "classic").</li>
          <li>Em <b>Repository access</b> escolha só o repositório do bot. Permissões: <b>Contents</b>, <b>Pull requests</b>, <b>Workflows</b>, <b>Secrets</b>, <b>Actions</b> = Read and write; <b>Metadata</b> = Read.</li>
          <li>Cole abaixo. Nunca peça "todos os repositórios".</li>
        </ol>
        <div className="grid md:grid-cols-3 gap-3 items-end">
          <label className="flex flex-col gap-1">Repositório (dono/nome)<input value={gh.repo} onChange={(e) => setGh({ ...gh, repo: e.target.value })} /></label>
          <label className="flex flex-col gap-1">Token<input type="password" autoComplete="off" value={gh.token} onChange={(e) => setGh({ ...gh, token: e.target.value })} /></label>
          <button disabled={busy || !gh.token} onClick={() => run(async () => { await api('/api/connections/github', 'POST', { label: 'GitHub', ...gh }); setGh({ ...gh, token: '' }); await load(); }, 'GitHub conectado.')} className="py-2.5 rounded-lg border border-plasma/40 text-plasma hover:bg-plasma/10 disabled:opacity-30">Validar e guardar</button>
        </div>
        <ConnList items={conns.filter((c) => c.provider === 'github')} onRevoke={(id) => run(async () => { await api(`/api/connections/${id}`, 'DELETE'); await load(); }, 'Revogado.')} />
      </Step>

      <Step n={4} done={cOk} title="Cloudflare — conta e permissão">
        <ol className="list-decimal ml-4 space-y-1 text-slate-400">
          <li>Crie a conta em <Link href="https://dash.cloudflare.com/sign-up">dash.cloudflare.com</Link>.</li>
          <li>Abra <Link href="https://dash.cloudflare.com/profile/api-tokens">My Profile → API Tokens</Link> → <b>Create Token</b> → modelo <b>Edit Cloudflare Workers</b>.</li>
          <li>Cole abaixo (nada de Global API Key).</li>
        </ol>
        <div className="grid md:grid-cols-3 gap-3 items-end">
          <label className="flex flex-col gap-1 md:col-span-2">Token<input type="password" autoComplete="off" value={cf.token} onChange={(e) => setCf({ token: e.target.value })} /></label>
          <button disabled={busy || !cf.token} onClick={() => run(async () => { await api('/api/connections/cloudflare', 'POST', { label: 'Cloudflare', ...cf }); setCf({ token: '' }); await load(); }, 'Cloudflare conectado.')} className="py-2.5 rounded-lg border border-plasma/40 text-plasma hover:bg-plasma/10 disabled:opacity-30">Validar e guardar</button>
        </div>
        <ConnList items={conns.filter((c) => c.provider === 'cloudflare')} onRevoke={(id) => run(async () => { await api(`/api/connections/${id}`, 'DELETE'); await load(); }, 'Revogado.')} />
      </Step>

      <Step n={5} done={pub.phase === 'done'} title="Publicar — o bot fica no ar sozinho">
        <p className="text-slate-400">Com GitHub e Cloudflare conectados, o bot grava os secrets no repositório, dispara o deploy, descobre o endereço e libera o login nele no Supabase. Depois, cada mudança no GitHub se publica sozinha.</p>
        <button disabled={!gOk || !cOk || pub.phase === 'running'} onClick={publish} className="px-5 py-2.5 rounded-lg border border-acid/40 text-acid hover:bg-acid/10 disabled:opacity-30">{pub.phase === 'running' ? 'Publicando…' : 'Publicar na Cloudflare'}</button>
        {pub.text && <p className={pub.phase === 'failed' ? 'text-alert' : 'text-slate-300'}>{pub.text}</p>}
        {pub.url && <p className="text-acid">Seu bot: <Link href={pub.url}>{pub.url}</Link></p>}
        {pub.dash && <p className="text-slate-300">Projeto na Cloudflare: <Link href={pub.dash}>{pub.dash}</Link></p>}
      </Step>
    </div>
  );
}

function ConnList({ items, onRevoke }: { items: ProviderConnection[]; onRevoke: (id: string) => void }) {
  return <>{items.filter((c) => c.status === 'active').map((c) => (
    <div key={c.id} className="rounded-lg border border-white/10 p-3">
      <div className="flex justify-between"><span className="text-white">{c.label}</span><button onClick={() => confirm('Revogar e apagar o token do cofre?') && onRevoke(c.id)} className="text-alert">Revogar</button></div>
      {c.details.map((d) => <div key={d} className="text-slate-400">✓ {d}</div>)}
      {c.warnings.map((w) => <div key={w} className="text-amber-300">⚠ {w}</div>)}
    </div>))}</>;
}
