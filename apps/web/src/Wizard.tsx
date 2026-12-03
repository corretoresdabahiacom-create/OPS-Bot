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
  const [edit, setEdit] = useState<{ id: string; label: string; limit: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sbForm, setSbForm] = useState({ label: '', token: '', projectLimit: 2 });
  const [accId, setAccId] = useState('');
  const [projects, setProjects] = useState<SupabaseProjectInfo[]>([]);
  const [ref, setRef] = useState('');
  const [mig, setMig] = useState<MigrationStatus[] | null>(null);
  const [gh, setGh] = useState({ token: '', repo: 'corretoresdabahiacom-create/OPS-Bot' });
  const [cf, setCf] = useState({ label: '', token: '' });
  const [ghLabel, setGhLabel] = useState('');
  const [selGh, setSelGh] = useState(''); const [repos, setRepos] = useState<{ name: string; push: boolean }[]>([]); const [selRepo, setSelRepo] = useState('');
  const [selCf, setSelCf] = useState(''); const [cfAccs, setCfAccs] = useState<{ id: string; name: string }[]>([]); const [selCfAcc, setSelCfAcc] = useState('');
  const [selSb, setSelSb] = useState('');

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

  const ghConns = conns.filter((c) => c.provider === 'github' && c.status === 'active');
  const cfConns = conns.filter((c) => c.provider === 'cloudflare' && c.status === 'active');
  useEffect(() => { if (!ghConns.some((c) => c.id === selGh)) setSelGh(ghConns[0]?.id ?? ''); }, [conns]);
  useEffect(() => { if (!cfConns.some((c) => c.id === selCf)) setSelCf(cfConns[0]?.id ?? ''); }, [conns]);
  useEffect(() => { setRepos([]); setSelRepo(''); if (selGh) run(async () => { const r = (await api<{ repos: { name: string; push: boolean }[] }>(`/api/connections/${selGh}/targets`)).repos; setRepos(r); setSelRepo((ghConns.find((c) => c.id === selGh)?.repo && r.find((x) => x.name === ghConns.find((c) => c.id === selGh)!.repo)?.name) || r.find((x) => x.name.toLowerCase() === gh.repo.toLowerCase())?.name || r.find((x) => x.push)?.name || r[0]?.name || ''); }); }, [selGh]);
  useEffect(() => { setCfAccs([]); setSelCfAcc(''); if (selCf) run(async () => { const a = (await api<{ accounts: { id: string; name: string }[] }>(`/api/connections/${selCf}/targets`)).accounts; setCfAccs(a); setSelCfAcc(a.length === 1 ? a[0]!.id : ''); }); }, [selCf]);
  useEffect(() => { if (!active.some((a) => a.id === selSb)) setSelSb(active[0]?.id ?? ''); }, [accounts]);
  const gOk = conns.some((c) => c.provider === 'github' && c.status === 'active');
  const cOk = conns.some((c) => c.provider === 'cloudflare' && c.status === 'active');
  const pending = mig?.filter((m) => m.state === 'pending' || m.state === 'adopted').length ?? 0;
  const dbOk = mig !== null && mig.every((m) => m.state === 'applied');
  const [pub, setPub] = useState<{ phase: 'idle' | 'running' | 'done' | 'failed'; text: string; url?: string; dash?: string; logUrl?: string | null }>({ phase: 'idle', text: '' });
  const publish = async () => {
    setPub({ phase: 'running', text: 'Gravando secrets no GitHub e iniciando o deploy…' });
    try {
      const { since } = await api<{ since: number }>('/api/publish/start', 'POST', { githubId: selGh, repo: selRepo, cloudflareId: selCf, cloudflareAccountId: selCfAcc || undefined });
      for (let i = 0; i < 90; i++) {
        await new Promise((r) => setTimeout(r, 4000));
        const st = await api<{ status: string; conclusion: string | null; url: string | null }>(`/api/publish/status?since=${since}&githubId=${selGh}&repo=${encodeURIComponent(selRepo)}`);
        setPub({ phase: 'running', text: `Deploy: ${st.status === 'none' ? 'aguardando início' : st.status}…`, logUrl: st.url });
        if (st.status === 'completed') {
          if (st.conclusion !== 'success') throw new Error(`O deploy terminou com "${st.conclusion}". Veja o log: ${st.url}`);
          const f = await api<{ url: string; dashboardUrl: string }>('/api/publish/finish', 'POST', { cloudflareId: selCf, cloudflareAccountId: selCfAcc || undefined, supabaseAccountId: selSb || undefined });
          setPub({ phase: 'done', text: 'Publicado e login liberado nesse endereço.', url: f.url, dash: f.dashboardUrl, logUrl: st.url });
          return;
        }
      }
      throw new Error('O deploy demorou demais; veja a aba Actions do GitHub.');
    } catch (e) { setPub({ phase: 'failed', text: (e as Error).message }); }
  };
  const total = 4, done = [active.length > 0, dbOk, gOk, cOk].filter(Boolean).length;

  return (
    <div className="space-y-5">
      <section className="glass rounded-2xl p-5 flex items-center justify-between">
        <div><div className="font-display text-sm text-white">Assistente de Conexões</div>
          <div className="font-mono text-xs text-slate-400 mt-1">Você cria as contas e gera os tokens uma vez. O bot valida e cifra. Estas conexões são do PRÓPRIO bot e valem para todos os apps; cada app novo é criado em Meus Apps.</div></div>
        <div className="font-mono text-xs text-neon">{done}/{total} concluídos</div>
      </section>
      {msg && <div role="alert" className={`fixed bottom-4 right-4 left-4 md:left-auto md:max-w-xl z-50 glass rounded-xl p-4 font-mono text-sm border ${msg.ok ? 'text-acid border-acid/40' : 'text-alert border-alert/50'}`}>
        <div className="flex justify-between gap-4"><span>{msg.ok ? '✓' : '✕'} {msg.text}</span><button onClick={() => setMsg(null)} className="text-slate-400">fechar</button></div></div>}

      <Step n={1} done={active.length > 0} title="Supabase — conta e permissão">
        <ol className="list-decimal ml-4 space-y-1 text-slate-400">
          <li>Entre (ou crie conta) em <Link href="https://supabase.com/dashboard">supabase.com/dashboard</Link> com o e-mail do projeto.</li>
          <li>Abra <Link href="https://supabase.com/dashboard/account/tokens">Account → Access Tokens</Link> e clique em <b>Generate new token</b>.</li>
          <li>Copie o token <b>inteiro</b> (começa com <b>sbp_</b>), sem restrição de escopo, e cole abaixo. Ele é validado, cifrado e nunca volta ao navegador.</li>
        </ol>
        <div className="grid md:grid-cols-4 gap-3 items-end">
          <label className="flex flex-col gap-1">Nome<input value={sbForm.label} placeholder="Conta OPS Bot" onChange={(e) => setSbForm({ ...sbForm, label: e.target.value })} /></label>
          <label className="flex flex-col gap-1">Token (sbp_…)<input type="password" autoComplete="off" value={sbForm.token} onChange={(e) => setSbForm({ ...sbForm, token: e.target.value })} /></label>
          <label className="flex flex-col gap-1">Limite de projetos<input type="number" min={1} value={sbForm.projectLimit} onChange={(e) => setSbForm({ ...sbForm, projectLimit: Number(e.target.value) })} /></label>
          <button disabled={busy || !sbForm.label || !sbForm.token} onClick={() => run(async () => { await api('/api/supabase/accounts', 'POST', sbForm); setSbForm({ label: '', token: '', projectLimit: 2 }); await load(); }, 'Conta Supabase conectada.')} className="py-2.5 rounded-lg border border-plasma/40 text-plasma hover:bg-plasma/10 disabled:opacity-30">Validar e guardar</button>
        </div>
        {active.map((a) => edit?.id === a.id
          ? <div key={a.id} className="flex flex-wrap items-end gap-2 text-slate-300">
              <label className="flex flex-col gap-1">Nome<input value={edit.label} onChange={(e) => setEdit({ ...edit, label: e.target.value })} /></label>
              <label className="flex flex-col gap-1">Limite<input type="number" min={1} className="w-20" value={edit.limit} onChange={(e) => setEdit({ ...edit, limit: Number(e.target.value) })} /></label>
              <button disabled={busy || edit.label.trim().length < 2} onClick={() => void run(async () => { await api(`/api/supabase/accounts/${a.id}`, 'POST', { label: edit.label.trim(), projectLimit: edit.limit }); setEdit(null); await load(); }, 'Conta atualizada.')} className="px-3 py-1.5 rounded-lg border border-acid/50 text-acid text-[11px]">Salvar</button>
              <button onClick={() => setEdit(null)} className="px-3 py-1.5 rounded-lg border border-white/10 text-slate-400 text-[11px]">Cancelar</button></div>
          : <div key={a.id} className="flex flex-wrap items-center gap-3 text-slate-300"><span>● {a.label} — {a.projectCount}/{a.projectLimit} projetos ativos</span>
          <button disabled={busy} onClick={() => setEdit({ id: a.id, label: a.label, limit: a.projectLimit })} className="px-2 py-0.5 rounded border border-neon/40 text-neon text-[11px] hover:bg-neon/10">Editar</button>
          <button disabled={busy} onClick={() => { if (confirm(`Remover a conta "${a.label}" da lista? O token dela será apagado do cofre. (Não apaga nada no Supabase.)`)) void run(async () => { await api(`/api/supabase/accounts/${a.id}?purge=1`, 'DELETE'); await load(); }, 'Conta removida.'); }} className="px-2 py-0.5 rounded border border-red-400/40 text-red-400 text-[11px] hover:bg-red-400/10">Remover</button></div>)}
        {active.length > 1 && <button disabled={busy} onClick={() => void run(async () => { const r = await api<{ merged: number; purged: number }>('/api/supabase/accounts/dedupe', 'POST'); await load(); setMsg({ ok: true, text: `Limpeza feita: ${r.merged} repetida(s) unida(s), ${r.purged} revogada(s) apagada(s).` }); })} className="px-3 py-1.5 rounded-lg border border-white/10 text-slate-300 hover:border-neon/40 text-[11px]">Limpar repetidas e revogadas</button>}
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
          {dbOk && <p className="text-acid">Banco pronto: todas as migrations aplicadas e verificadas.</p>}
        </>}
      </Step>

      <Step n={3} done={gOk} title="GitHub — conta e permissão">
        <ol className="list-decimal ml-4 space-y-1 text-slate-400">
          <li>Abra <Link href="https://github.com/settings/personal-access-tokens/new">Fine-grained token</Link> (recomendado, não o "classic").</li>
          <li>Em <b>Repository access</b> escolha <b>All repositories</b> (necessário para o bot criar e usar os repositórios dos apps; use uma conta GitHub só de projetos). Permissões = Read and write: <b>Administration</b> (criar repositório), <b>Contents</b>, <b>Pull requests</b>, <b>Workflows</b>, <b>Secrets</b>, <b>Actions</b>; <b>Metadata</b> = Read.</li>
          <li>Cole abaixo. Não use token "classic" nem de outra conta.</li>
        </ol>
        <ConnList items={ghConns} selected={selGh} onSelect={setSelGh} onRevoke={(id) => run(async () => { await api(`/api/connections/${id}`, 'DELETE'); await load(); }, 'Revogado.')} />
        {repos.length > 0 && <label className="flex flex-col gap-1">Repositório do PRÓPRIO bot (só para republicá-lo; apps ficam em Meus Apps)<select value={selRepo} onChange={(e) => setSelRepo(e.target.value)}>{repos.map((r) => <option key={r.name} value={r.name}>{r.name}{r.push ? '' : ' (sem permissão de escrita)'}</option>)}</select></label>}
        <div className="grid md:grid-cols-3 gap-3 items-end border-t border-white/5 pt-3">
          <label className="flex flex-col gap-1">{ghConns.length ? 'Adicionar outra conta — nome' : 'Nome da conta'}<input value={ghLabel} placeholder="GitHub pessoal" onChange={(e) => setGhLabel(e.target.value)} /></label>
          <label className="flex flex-col gap-1">Token<input type="password" autoComplete="off" value={gh.token} onChange={(e) => setGh({ ...gh, token: e.target.value })} /></label>
          <button disabled={busy || !gh.token} onClick={() => run(async () => { const c = await api<{ id: string }>('/api/connections/github', 'POST', { label: ghLabel || 'GitHub', token: gh.token }); setGh({ ...gh, token: '' }); setGhLabel(''); await load(); setSelGh(c.id); }, 'GitHub conectado.')} className="py-2.5 rounded-lg border border-plasma/40 text-plasma hover:bg-plasma/10 disabled:opacity-30">Validar e guardar</button>
        </div>
      </Step>

      <Step n={4} done={cOk} title="Cloudflare — conta e permissão">
        <ol className="list-decimal ml-4 space-y-1 text-slate-400">
          <li>Crie a conta em <Link href="https://dash.cloudflare.com/sign-up">dash.cloudflare.com</Link>.</li>
          <li>Abra <Link href="https://dash.cloudflare.com/profile/api-tokens">My Profile → API Tokens</Link> → <b>Create Token</b> → modelo <b>Edit Cloudflare Workers</b>.</li>
          <li>Cole abaixo (nada de Global API Key).</li>
        </ol>
        <ConnList items={cfConns} selected={selCf} onSelect={setSelCf} onRevoke={(id) => run(async () => { await api(`/api/connections/${id}`, 'DELETE'); await load(); }, 'Revogado.')} />
        {cfAccs.length > 1 && <label className="flex flex-col gap-1">Conta Cloudflare para publicar<select value={selCfAcc} onChange={(e) => setSelCfAcc(e.target.value)}><option value="">— escolha —</option>{cfAccs.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>}
        <div className="grid md:grid-cols-3 gap-3 items-end border-t border-white/5 pt-3">
          <label className="flex flex-col gap-1">{cfConns.length ? 'Adicionar outra conta — nome' : 'Nome da conta'}<input value={cf.label} placeholder="Cloudflare pessoal" onChange={(e) => setCf({ ...cf, label: e.target.value })} /></label>
          <label className="flex flex-col gap-1">Token<input type="password" autoComplete="off" value={cf.token} onChange={(e) => setCf({ ...cf, token: e.target.value })} /></label>
          <button disabled={busy || !cf.token} onClick={() => run(async () => { const c = await api<{ id: string }>('/api/connections/cloudflare', 'POST', { label: cf.label || 'Cloudflare', token: cf.token }); setCf({ label: '', token: '' }); await load(); setSelCf(c.id); }, 'Cloudflare conectado.')} className="py-2.5 rounded-lg border border-plasma/40 text-plasma hover:bg-plasma/10 disabled:opacity-30">Validar e guardar</button>
        </div>
      </Step>

      <Step n={5} done={pub.phase === 'done'} title="Republicar o próprio bot (opcional)">
        <p className="text-amber-300">Não é necessário para criar apps. Este botão atualiza só o próprio OPS Bot. Para publicar um app: Meus Apps → escolha o app → chat → "publique o site".</p>
        <p className="text-slate-400">Com GitHub e Cloudflare conectados, o bot grava os secrets no repositório, dispara o deploy, descobre o endereço e libera o login nele no Supabase. Depois, cada mudança no GitHub se publica sozinha.</p>
        {active.length > 1 && <label className="flex flex-col gap-1">Conta Supabase do login do bot<select value={selSb} onChange={(e) => setSelSb(e.target.value)}>{active.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>}
        <button disabled={!gOk || !cOk || !selRepo || (cfAccs.length > 1 && !selCfAcc) || pub.phase === 'running'} onClick={publish} className="px-5 py-2.5 rounded-lg border border-acid/40 text-acid hover:bg-acid/10 disabled:opacity-30">{pub.phase === 'running' ? 'Publicando…' : 'Publicar na Cloudflare'}</button>
        {pub.text && <p className={pub.phase === 'failed' ? 'text-alert' : 'text-slate-300'}>{pub.text}</p>}
        {pub.url && <p className="text-acid">Seu bot: <Link href={pub.url}>{pub.url}</Link></p>}
        {pub.dash && <p className="text-slate-300">Projeto na Cloudflare: <Link href={pub.dash}>{pub.dash}</Link></p>}
      </Step>
    </div>
  );
}

function ConnList({ items, selected, onSelect, onRevoke }: { items: ProviderConnection[]; selected: string; onSelect: (id: string) => void; onRevoke: (id: string) => void }) {
  return <>{items.map((c) => (
    <div key={c.id} onClick={() => onSelect(c.id)} className={`rounded-lg border p-3 cursor-pointer ${selected === c.id ? 'border-neon/60 bg-neon/5' : 'border-white/10'}`}>
      <div className="flex justify-between"><span className="text-white">{selected === c.id ? '◉' : '○'} {c.label}</span><button onClick={(e) => { e.stopPropagation(); if (confirm('Revogar e apagar o token do cofre?')) onRevoke(c.id); }} className="text-alert">Revogar</button></div>
      {c.details.map((d) => <div key={d} className="text-slate-400">✓ {d}</div>)}
      {c.warnings.map((w) => <div key={w} className="text-amber-300">⚠ {w}</div>)}
    </div>))}</>;
}
