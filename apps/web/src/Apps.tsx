import { useCallback, useEffect, useState } from 'react';
import { api, apiImage } from './api';
import { Chat } from './Chat';
import Wizard from './Wizard';

type Status = 'planejado' | 'em_construcao' | 'no_ar' | 'com_problema' | 'arquivado';
interface AppRow { id: string; name: string; repo?: string; githubAccount?: string; localFolder?: string; supabaseAccount?: string; supabaseRef?: string; siteUrl?: string; status: Status; notes?: string; updatedAt: number }
type Draft = Partial<Omit<AppRow, 'id' | 'updatedAt'>> & { name: string };
const STATUS: [Status, string, string][] = [['planejado', 'Planejado', 'text-slate-400'], ['em_construcao', 'Em construção', 'text-amber-300'], ['no_ar', 'No ar', 'text-acid'], ['com_problema', 'Com problema', 'text-red-400'], ['arquivado', 'Arquivado', 'text-slate-500']];
const stLabel = (s: Status) => STATUS.find((x) => x[0] === s);
const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
const inside = (p: string, roots: string[]) => roots.some((r) => norm(p) === norm(r) || norm(p).startsWith(norm(r) + '/'));
const inp = 'w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-slate-200 font-mono text-xs focus:border-neon/50 outline-none';

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return <label className="block font-mono text-xs text-slate-400">{label}{children}{hint && <span className="block mt-1 text-[11px] text-slate-500">{hint}</span>}</label>;
}

/** Formulário completo do app: usado no cadastro de um app novo e na edição. Nunca guarda senhas, chaves ou tokens. */
function AppForm({ value, onChange, lockName, roots }: { value: Draft; onChange: (d: Draft) => void; lockName?: boolean; roots: string[] | null }) {
  const set = (k: keyof Draft, v: string) => onChange({ ...value, [k]: v });
  const covered = value.localFolder && roots ? inside(value.localFolder, roots) : null;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <Field label="Nome do app *"><input className={`${inp} mt-1`} value={value.name} disabled={lockName} maxLength={60} onChange={(e) => set('name', e.target.value)} placeholder="Ex.: Cadastro de Clientes" /></Field>
      <Field label="Conta GitHub (usuário)" hint="Só o nome de usuário, ex.: corretoresdabahiacom-create"><input className={`${inp} mt-1`} value={value.githubAccount ?? ''} maxLength={39} onChange={(e) => set('githubAccount', e.target.value)} /></Field>
      <Field label="Repositório (dono/nome)"><input className={`${inp} mt-1`} value={value.repo ?? ''} maxLength={120} onChange={(e) => set('repo', e.target.value)} placeholder="dono/nome-do-repo" /></Field>
      <Field label="Conta Supabase (rótulo ou e-mail)" hint="Só o rótulo. A senha nunca é guardada aqui."><input className={`${inp} mt-1`} value={value.supabaseAccount ?? ''} maxLength={80} onChange={(e) => set('supabaseAccount', e.target.value)} /></Field>
      <Field label="Pasta do projeto no computador" hint={covered === true ? '✓ Dentro de uma pasta autorizada do Executor Local (PowerShell).' : covered === false ? '✕ Fora das pastas autorizadas do Executor Local: pareie de novo incluindo esta pasta (aba Executor Local).' : 'Caminho completo, ex.: C:\\Projetos\\app. O bot só usa o PowerShell dentro dela.'}><input className={`${inp} mt-1`} value={value.localFolder ?? ''} maxLength={200} onChange={(e) => set('localFolder', e.target.value)} placeholder="C:\Projetos\meu-app" /></Field>
      <Field label="Endereço do site (https)"><input className={`${inp} mt-1`} value={value.siteUrl ?? ''} maxLength={200} onChange={(e) => set('siteUrl', e.target.value)} placeholder="https://..." /></Field>
      <Field label="Status"><select className={`${inp} mt-1`} value={value.status ?? 'planejado'} onChange={(e) => set('status', e.target.value)}>{STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
      <Field label="Observações (sem senhas ou chaves)"><input className={`${inp} mt-1`} value={value.notes ?? ''} maxLength={200} onChange={(e) => set('notes', e.target.value)} /></Field>
    </div>);
}

const SECTIONS: [string, string][] = [['registro', 'Registro'], ['banco', 'Banco (Supabase)'], ['pc', 'Pasta no computador'], ['site', 'Publicação']];

/** Planilha do app: cabeçalho com botões que expandem/recolhem cada parte do registro e, logo abaixo, o chat só deste app. */
function AppSheet({ row, roots, onSave, onRemove, onClose }: { row: AppRow; roots: string[] | null; onSave: (d: Draft) => Promise<void>; onRemove: () => void; onClose: () => void }) {
  const [open, setOpen] = useState<Set<string>>(new Set(['registro']));
  const [draft, setDraft] = useState<Draft>(row); const [busy, setBusy] = useState(false);
  useEffect(() => { setDraft(row); }, [row]);
  const toggle = (k: string) => setOpen((o) => { const n = new Set(o); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const all = open.size === SECTIONS.length;
  const dirty = JSON.stringify({ ...draft, id: undefined, updatedAt: undefined }) !== JSON.stringify({ ...row, id: undefined, updatedAt: undefined });
  const st = stLabel(row.status);
  const show = (k: string) => open.has(k);
  return (
    <section className="glass rounded-2xl border border-neon/20 overflow-hidden" aria-label={`Planilha do app ${row.name}`}>
      <header className="bg-white/5 px-4 py-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-sm tracking-[.2em] text-neon">{row.name.toUpperCase()} <span className={`ml-2 font-mono text-[11px] tracking-normal ${st?.[2]}`}>● {st?.[1]}</span></h2>
          <div className="flex flex-wrap gap-2 font-mono text-xs">
            <button onClick={() => setOpen(new Set(all ? [] : SECTIONS.map(([k]) => k)))} className="px-3 py-1.5 rounded-lg border border-white/10 text-slate-300 hover:border-neon/40">{all ? '▴ Recolher tudo' : '▾ Expandir tudo'}</button>
            <button onClick={onClose} className="px-3 py-1.5 rounded-lg border border-white/10 text-slate-400">Fechar</button>
          </div>
        </div>
        <div className="flex flex-wrap gap-2 font-mono text-xs" role="group" aria-label="Partes do registro">
          {SECTIONS.map(([k, l]) => <button key={k} onClick={() => toggle(k)} aria-expanded={show(k)} className={`px-3 py-1.5 rounded-lg border ${show(k) ? 'border-neon/50 text-neon bg-neon/10' : 'border-white/10 text-slate-400 hover:text-neon'}`}>{show(k) ? '▾' : '▸'} {l}</button>)}
        </div>
      </header>
      <div className="p-4 space-y-4">
        {open.size > 0 && (
          <div className="space-y-4">
            {show('registro') && <div className="space-y-2"><h3 className="font-mono text-[11px] text-slate-500 tracking-widest">REGISTRO</h3>
              <div className="grid gap-3 md:grid-cols-2">
                <Field label="Nome"><input className={`${inp} mt-1`} value={draft.name} disabled /></Field>
                <Field label="Status"><select className={`${inp} mt-1`} value={draft.status ?? 'planejado'} onChange={(e) => setDraft({ ...draft, status: e.target.value as Status })}>{STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
                <Field label="Conta GitHub (usuário)"><input className={`${inp} mt-1`} value={draft.githubAccount ?? ''} maxLength={39} onChange={(e) => setDraft({ ...draft, githubAccount: e.target.value })} /></Field>
                <Field label="Repositório (dono/nome)"><input className={`${inp} mt-1`} value={draft.repo ?? ''} maxLength={120} onChange={(e) => setDraft({ ...draft, repo: e.target.value })} /></Field>
                <div className="md:col-span-2"><Field label="Observações (sem senhas ou chaves)"><input className={`${inp} mt-1`} value={draft.notes ?? ''} maxLength={200} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} /></Field></div>
              </div></div>}
            {show('banco') && <div className="space-y-2"><h3 className="font-mono text-[11px] text-slate-500 tracking-widest">BANCO (SUPABASE)</h3>
              <div className="grid gap-3 md:grid-cols-2">
                <Field label="Conta Supabase (rótulo ou e-mail)" hint="Só o rótulo. A senha nunca é guardada aqui."><input className={`${inp} mt-1`} value={draft.supabaseAccount ?? ''} maxLength={80} onChange={(e) => setDraft({ ...draft, supabaseAccount: e.target.value })} /></Field>
                <Field label="Projeto Supabase (ref)" hint="Preenchido pelo bot ao criar o banco."><input className={`${inp} mt-1`} value={draft.supabaseRef ?? ''} maxLength={20} onChange={(e) => setDraft({ ...draft, supabaseRef: e.target.value })} /></Field>
              </div></div>}
            {show('pc') && <div className="space-y-2"><h3 className="font-mono text-[11px] text-slate-500 tracking-widest">PASTA NO COMPUTADOR</h3>
              <AppFormPc draft={draft} setDraft={setDraft} roots={roots} /></div>}
            {show('site') && <div className="space-y-2"><h3 className="font-mono text-[11px] text-slate-500 tracking-widest">PUBLICAÇÃO</h3>
              <Field label="Endereço do site (https)"><input className={`${inp} mt-1`} value={draft.siteUrl ?? ''} maxLength={200} onChange={(e) => setDraft({ ...draft, siteUrl: e.target.value })} /></Field>
              {row.siteUrl && <a href={row.siteUrl} target="_blank" rel="noreferrer noopener" className="font-mono text-xs text-plasma underline">Abrir o site</a>}</div>}
            <div className="flex flex-wrap gap-2 font-mono text-xs">
              <button disabled={busy || !dirty} onClick={() => { setBusy(true); void onSave(draft).finally(() => setBusy(false)); }} className="px-4 py-2 rounded-lg bg-neon/15 border border-neon/40 text-neon disabled:opacity-40">Salvar registro</button>
              <button onClick={onRemove} className="px-3 py-2 rounded-lg border border-red-400/40 text-red-400">Remover do registro</button>
            </div>
          </div>)}
        <div className="border-t border-white/10 pt-4 space-y-2">
          <h3 className="font-mono text-[11px] text-slate-500 tracking-widest">CHAT DO APP</h3>
          <p className="font-mono text-[11px] text-slate-500">O bot só enxerga este registro e só propõe ações neste repositório, conta GitHub e pasta. Cada alteração pede a sua aprovação aqui mesmo.</p>
          <Chat key={row.id} appId={row.id} />
        </div>
      </div>
    </section>);
}

function AppFormPc({ draft, setDraft, roots }: { draft: Draft; setDraft: (d: Draft) => void; roots: string[] | null }) {
  const covered = draft.localFolder && roots ? inside(draft.localFolder, roots) : null;
  return (
    <div className="space-y-2">
      <Field label="Pasta do projeto no computador" hint="Caminho completo, ex.: C:\Projetos\app. O bot usa o PowerShell (Executor Local) só dentro dela.">
        <input className={`${inp} mt-1`} value={draft.localFolder ?? ''} maxLength={200} onChange={(e) => setDraft({ ...draft, localFolder: e.target.value })} placeholder="C:\Projetos\meu-app" /></Field>
      {covered === true && <div className="font-mono text-[11px] text-acid">✓ Dentro de uma pasta autorizada do Executor Local.</div>}
      {covered === false && <div className="font-mono text-[11px] text-amber-300">✕ Fora das pastas autorizadas do Executor Local. Na aba "Executor Local", pareie o PC incluindo esta pasta; senão o bot não consegue usar o PowerShell nela.</div>}
      {roots && !roots.length && <div className="font-mono text-[11px] text-amber-300">Nenhum PC pareado ainda: aba "Executor Local".</div>}
    </div>);
}

/** Meus Apps: planilha de todos os apps (dados públicos) + a planilha de cada app com chat. Nunca guarda senhas ou chaves. */
export function Apps() {
  const [rows, setRows] = useState<AppRow[] | null>(null); const [sel, setSel] = useState<string | null>(null);
  const [err, setErr] = useState(''); const [roots, setRoots] = useState<string[] | null>(null);
  const [novo, setNovo] = useState<Draft | null>(null); const [busy, setBusy] = useState(false); const [conn, setConn] = useState(false);
  const load = useCallback(async () => { try { setRows(await api<AppRow[]>('/api/apps')); setErr(''); } catch (e) { setErr((e as Error).message); } }, []);
  useEffect(() => { void load(); api<{ devices: { roots: string[]; revoked?: boolean }[] }>('/api/lea/devices').then((d) => setRoots(d.devices.filter((x) => !x.revoked).flatMap((x) => x.roots))).catch(() => setRoots(null)); }, [load]);
  const save = async (d: Draft) => { setErr(''); try { await api('/api/apps', 'POST', d); await load(); } catch (e) { setErr((e as Error).message); throw e; } };
  const remove = async (id: string) => { if (!confirm('Remover este app do registro? (não apaga repositório, banco, site nem arquivos)')) return; try { await api(`/api/apps/${id}`, 'DELETE'); setSel(null); await load(); } catch (e) { setErr((e as Error).message); } };
  const download = async () => { try { const u = await apiImage('/api/apps/export'); const a = document.createElement('a'); a.href = u; a.download = 'registro-de-apps.csv'; a.click(); } catch (e) { setErr((e as Error).message); } };
  const cur = rows?.find((r) => r.id === sel);
  return (
    <div className="space-y-4">
      <div className="glass rounded-xl p-3 font-mono text-xs text-slate-400">Cada app tem a sua planilha e o seu chat. O registro guarda só dados públicos: <span className="text-acid">senhas, chaves e tokens nunca entram aqui</span>; ficam nos secrets do GitHub/Cloudflare e no cofre do bot.</div>
      <div className="flex flex-wrap gap-2 font-mono text-xs">
        <button onClick={() => setNovo(novo ? null : { name: '', status: 'planejado' })} className="px-4 py-2 rounded-lg bg-neon/15 border border-neon/40 text-neon">{novo ? '✕ Cancelar' : '+ Novo app'}</button>
        <button onClick={() => void download()} className="px-4 py-2 rounded-lg border border-white/10 text-slate-300 hover:border-neon/40">⭳ Baixar para Excel (.csv)</button>
        <button onClick={() => setConn(!conn)} aria-expanded={conn} className="px-4 py-2 rounded-lg border border-white/10 text-slate-300 hover:border-neon/40">{conn ? '▾' : '▸'} Conexões (GitHub, Cloudflare, IAs)</button>
      </div>
      {conn && <div className="glass rounded-2xl p-4 border border-white/10"><Wizard /></div>}
      {novo && (
        <section className="glass rounded-2xl p-4 border border-neon/30 space-y-4" aria-label="Cadastro de app novo">
          <h2 className="font-display text-sm tracking-[.2em] text-neon">NOVO APP · CADASTRO COMPLETO</h2>
          <AppForm value={novo} onChange={setNovo} roots={roots} />
          <div className="flex gap-2 font-mono text-xs">
            <button disabled={busy || novo.name.trim().length < 2} onClick={() => { setBusy(true); void save({ ...novo, name: novo.name.trim() }).then(() => { setSel(novo.name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')); setNovo(null); }).catch(() => undefined).finally(() => setBusy(false)); }} className="px-4 py-2 rounded-lg bg-acid/20 border border-acid/50 text-acid disabled:opacity-40">Salvar e abrir a planilha</button>
          </div>
          <p className="font-mono text-[11px] text-slate-500">Depois de salvar, peça no chat do app para criar o repositório, o banco e o site: o bot pergunta o que faltar e você aprova cada etapa.</p>
        </section>)}
      {err && <div role="alert" className="font-mono text-xs text-red-400">{err}</div>}
      {!rows && !err && <div aria-busy="true" className="font-mono text-xs text-slate-400 animate-pulse">Carregando…</div>}
      {rows && <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full font-mono text-xs min-w-[860px]">
          <thead className="bg-white/5 text-slate-400 text-left"><tr><th className="px-3 py-2 w-8">#</th>{['App', 'Conta GitHub', 'Repositório', 'Conta Supabase', 'Pasta no PC', 'Site', 'Status'].map((l) => <th key={l} className="px-3 py-2">{l}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={r.id} onClick={() => setSel(r.id)} className={`cursor-pointer border-t border-white/5 hover:bg-neon/5 ${sel === r.id ? 'bg-neon/10' : ''}`}>
              <td className="px-3 py-2 text-slate-500">{i + 1}</td><td className="px-3 py-2 text-white">{r.name}</td><td className="px-3 py-2">{r.githubAccount ?? '—'}</td><td className="px-3 py-2">{r.repo ?? '—'}</td><td className="px-3 py-2">{r.supabaseAccount ?? '—'}</td><td className="px-3 py-2 max-w-[220px] truncate" title={r.localFolder}>{r.localFolder ?? '—'}</td>
              <td className="px-3 py-2">{r.siteUrl ? <a href={r.siteUrl} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className="text-plasma underline">abrir</a> : '—'}</td>
              <td className={`px-3 py-2 ${stLabel(r.status)?.[2]}`}>{stLabel(r.status)?.[1]}</td>
            </tr>))}
            {!rows.length && <tr><td colSpan={8} className="px-3 py-6 text-slate-500">Nenhum app ainda. Clique em "+ Novo app".</td></tr>}
          </tbody>
        </table></div>}
      {cur && <AppSheet row={cur} roots={roots} onSave={save} onRemove={() => void remove(cur.id)} onClose={() => setSel(null)} />}
    </div>
  );
}
