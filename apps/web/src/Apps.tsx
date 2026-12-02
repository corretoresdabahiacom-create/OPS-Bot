import { useCallback, useEffect, useState } from 'react';
import { api, apiImage } from './api';
import { Chat } from './Chat';

type Status = 'planejado' | 'em_construcao' | 'no_ar' | 'com_problema' | 'arquivado';
interface AppRow { id: string; name: string; repo?: string; supabaseAccount?: string; supabaseRef?: string; siteUrl?: string; status: Status; notes?: string; updatedAt: number }
const STATUS: [Status, string, string][] = [['planejado', 'Planejado', 'text-slate-400'], ['em_construcao', 'Em construção', 'text-amber-300'], ['no_ar', 'No ar', 'text-acid'], ['com_problema', 'Com problema', 'text-red-400'], ['arquivado', 'Arquivado', 'text-slate-500']];
const COLS: [keyof AppRow, string][] = [['name', 'App'], ['repo', 'Repositório'], ['supabaseAccount', 'Conta Supabase'], ['supabaseRef', 'Projeto Supabase'], ['siteUrl', 'Site'], ['status', 'Status'], ['notes', 'Observações']];

/** Registro de apps em formato de planilha + Central do app (chat que só enxerga o registro do app aberto). Nunca guarda senhas ou chaves. */
export function Apps() {
  const [rows, setRows] = useState<AppRow[] | null>(null); const [sel, setSel] = useState<string | null>(null);
  const [err, setErr] = useState(''); const [novo, setNovo] = useState(''); const [busy, setBusy] = useState(false);
  const load = useCallback(async () => { try { setRows(await api<AppRow[]>('/api/apps')); setErr(''); } catch (e) { setErr((e as Error).message); } }, []);
  useEffect(() => { void load(); }, [load]);
  const save = async (r: Partial<AppRow> & { name: string }) => { setBusy(true); setErr(''); try { await api('/api/apps', 'POST', r); await load(); } catch (e) { setErr((e as Error).message); } setBusy(false); };
  const remove = async (id: string) => { if (!confirm('Remover este app do registro? (não apaga repositório, banco nem site)')) return; try { await api(`/api/apps/${id}`, 'DELETE'); setSel(null); await load(); } catch (e) { setErr((e as Error).message); } };
  const download = async () => { try { const u = await apiImage('/api/apps/export'); const a = document.createElement('a'); a.href = u; a.download = 'registro-de-apps.csv'; a.click(); } catch (e) { setErr((e as Error).message); } };
  const cur = rows?.find((r) => r.id === sel);
  return (
    <div className="space-y-4">
      <div className="glass rounded-xl p-3 font-mono text-xs text-slate-400">Registro de apps: só dados públicos. <span className="text-acid">Senhas, chaves e tokens nunca entram aqui</span>; ficam nos secrets do GitHub/Cloudflare e no cofre do bot. O chat de cada app vê apenas a linha dele.</div>
      <div className="flex flex-wrap gap-2 font-mono text-xs">
        <input aria-label="Nome do novo app" value={novo} onChange={(e) => setNovo(e.target.value)} placeholder="Nome do novo app" className="bg-black/40 border border-white/10 rounded-lg px-3 py-2" />
        <button disabled={busy || novo.trim().length < 2} onClick={() => { void save({ name: novo.trim(), status: 'planejado' }).then(() => setNovo('')); }} className="px-4 py-2 rounded-lg bg-neon/15 border border-neon/40 text-neon disabled:opacity-40">+ Adicionar linha</button>
        <button onClick={() => void download()} className="px-4 py-2 rounded-lg border border-white/10 text-slate-300 hover:border-neon/40">⭳ Baixar para Excel (.csv)</button>
      </div>
      {err && <div role="alert" className="font-mono text-xs text-red-400">{err}</div>}
      {!rows && !err && <div aria-busy="true" className="font-mono text-xs text-slate-400 animate-pulse">Carregando…</div>}
      {rows && <div className="overflow-x-auto rounded-xl border border-white/10">
        <table className="w-full font-mono text-xs min-w-[720px]">
          <thead className="bg-white/5 text-slate-400 text-left"><tr><th className="px-3 py-2 w-8">#</th>{COLS.map(([, l]) => <th key={l} className="px-3 py-2">{l}</th>)}</tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={r.id} onClick={() => setSel(r.id)} className={`cursor-pointer border-t border-white/5 hover:bg-neon/5 ${sel === r.id ? 'bg-neon/10' : ''}`}>
              <td className="px-3 py-2 text-slate-500">{i + 1}</td>
              <td className="px-3 py-2 text-white">{r.name}</td><td className="px-3 py-2">{r.repo ?? '—'}</td><td className="px-3 py-2">{r.supabaseAccount ?? '—'}</td><td className="px-3 py-2">{r.supabaseRef ?? '—'}</td>
              <td className="px-3 py-2">{r.siteUrl ? <a href={r.siteUrl} target="_blank" rel="noreferrer noopener" onClick={(e) => e.stopPropagation()} className="text-plasma underline">abrir</a> : '—'}</td>
              <td className={`px-3 py-2 ${STATUS.find((s) => s[0] === r.status)?.[2]}`}>{STATUS.find((s) => s[0] === r.status)?.[1]}</td><td className="px-3 py-2 text-slate-400">{r.notes ?? ''}</td>
            </tr>))}
            {!rows.length && <tr><td colSpan={8} className="px-3 py-6 text-slate-500">Nenhum app ainda. Adicione uma linha ou peça no Chat: "crie um site de ... com banco de dados". Ao final de todo projeto novo o bot registra o app aqui.</td></tr>}
          </tbody>
        </table></div>}
      {cur && (
        <section className="glass rounded-2xl p-4 border border-neon/20 space-y-4" aria-label={`Central do app ${cur.name}`}>
          <div className="flex flex-wrap items-center justify-between gap-2"><h2 className="font-display text-sm tracking-[.2em] text-neon">CENTRAL · {cur.name.toUpperCase()}</h2>
            <div className="flex gap-2 font-mono text-xs"><select aria-label="Status" value={cur.status} onChange={(e) => void save({ ...cur, status: e.target.value as Status })} className="bg-black/40 border border-white/10 rounded-lg px-2 py-1.5">{STATUS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
              <button onClick={() => void remove(cur.id)} className="px-3 py-1.5 rounded-lg border border-red-400/40 text-red-400">Remover do registro</button><button onClick={() => setSel(null)} className="px-3 py-1.5 rounded-lg border border-white/10 text-slate-400">Fechar</button></div></div>
          <label className="block font-mono text-xs text-slate-400">Observações (sem senhas ou chaves)
            <input defaultValue={cur.notes ?? ''} key={cur.id + cur.updatedAt} maxLength={200} onBlur={(e) => { if (e.target.value !== (cur.notes ?? '')) void save({ ...cur, notes: e.target.value }); }} className="mt-1 w-full bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-slate-200" /></label>
          <p className="font-mono text-[11px] text-slate-500">Converse sobre este app. O bot só enxerga esta linha e só propõe ações neste repositório e neste projeto; cada alteração continua pedindo a sua aprovação.</p>
          <Chat key={cur.id} appId={cur.id} />
        </section>)}
    </div>
  );
}
