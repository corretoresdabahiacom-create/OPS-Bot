import { useEffect, useState } from 'react';
import type { ProjectBinding, SupabaseAccount, SupabaseProjectInfo } from '@uob/contracts';

const API = (import.meta as unknown as { env: Record<string, string | undefined> }).env.VITE_API_URL ?? 'http://localhost:8787';

export default function SupabaseAccounts() {
  const [owner, setOwner] = useState('');
  const [accounts, setAccounts] = useState<SupabaseAccount[]>([]);
  const [bindings, setBindings] = useState<ProjectBinding[]>([]);
  const [projects, setProjects] = useState<Record<string, SupabaseProjectInfo[]>>({});
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ label: '', token: '', projectLimit: 2 });
  const [bind, setBind] = useState({ projectId: '', accountId: '', projectRef: '' });

  const req = async <T,>(path: string, method = 'GET', body?: unknown): Promise<T> => {
    const r = await fetch(`${API}${path}`, { method, headers: { 'content-type': 'application/json', authorization: `Bearer ${owner}` }, body: body ? JSON.stringify(body) : undefined });
    const data = await r.json();
    if (!r.ok) throw new Error(data.error ?? `HTTP ${r.status}`);
    return data as T;
  };
  const run = async (fn: () => Promise<void>, ok?: string) => {
    setBusy(true); setMsg(null);
    try { await fn(); if (ok) setMsg({ ok: true, text: ok }); } catch (e) { setMsg({ ok: false, text: e instanceof TypeError ? `API offline em ${API} — rode \`npx wrangler dev\` em apps/api.` : (e as Error).message }); }
    setBusy(false);
  };
  const load = () => run(async () => { setAccounts(await req('/api/supabase/accounts')); setBindings(await req('/api/bindings')); });
  const loadProjects = (id: string) => run(async () => { const p = await req<SupabaseProjectInfo[]>(`/api/supabase/accounts/${id}/projects`); setProjects((x) => ({ ...x, [id]: p })); });

  useEffect(() => { if (bind.accountId && !projects[bind.accountId]) loadProjects(bind.accountId); }, [bind.accountId]);

  const label = (id: string) => accounts.find((a) => a.id === id)?.label ?? id.slice(0, 8);

  return (
    <div className="space-y-5">
      <section className="glass rounded-2xl p-5 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-xs font-mono flex-1 min-w-60">Chave do proprietário (OWNER_DEV_TOKEN — provisória até login com MFA)
          <input type="password" autoComplete="off" value={owner} onChange={(e) => setOwner(e.target.value)} />
        </label>
        <button disabled={!owner || busy} onClick={load} className="px-5 py-2.5 rounded-lg border border-neon/40 text-neon font-mono text-xs hover:bg-neon/10 disabled:opacity-30">Conectar ao cofre</button>
      </section>
      {msg && <p className={`font-mono text-sm ${msg.ok ? 'text-acid' : 'text-alert'}`}>{msg.ok ? '✓' : '✕'} {msg.text}</p>}

      <div className="grid lg:grid-cols-3 gap-5">
        <section className="glass rounded-2xl p-5 lg:col-span-2">
          <h2 className="font-display text-xs tracking-[.3em] text-neon/80 mb-4">CONTAS SUPABASE</h2>
          {!accounts.length ? <p className="text-slate-500 font-mono text-sm">Nenhuma conta cadastrada.</p> : (
            <div className="grid sm:grid-cols-2 gap-3">
              {accounts.map((a) => {
                const pct = Math.min(100, (a.projectCount / a.projectLimit) * 100);
                return (
                  <div key={a.id} className={`rounded-xl border p-4 ${a.status === 'active' ? 'border-neon/20' : 'border-alert/30 opacity-60'}`}>
                    <div className="flex justify-between items-start">
                      <div><div className="font-display text-sm text-white">{a.label}</div><div className="font-mono text-[11px] text-slate-500">{a.organizations.join(', ') || '—'}</div></div>
                      <span className={`font-mono text-[10px] px-2 py-0.5 rounded border ${a.status === 'active' ? 'text-acid border-acid/40' : 'text-alert border-alert/40'}`}>{a.status}</span>
                    </div>
                    <div className="mt-4 font-mono text-xs flex justify-between"><span>Projetos ativos</span><span className={pct >= 100 ? 'text-alert' : 'text-neon'}>{a.projectCount}/{a.projectLimit}</span></div>
                    <div className="h-1.5 rounded bg-white/5 mt-1 overflow-hidden"><div className={`h-full ${pct >= 100 ? 'bg-alert' : 'bg-gradient-to-r from-neon to-plasma'}`} style={{ width: `${pct}%` }} /></div>
                    {a.status === 'active' && <div className="flex gap-2 mt-4 font-mono text-[11px]">
                      <button onClick={() => run(async () => { const n = await req<SupabaseAccount>(`/api/supabase/accounts/${a.id}/refresh`, 'POST'); setAccounts((x) => x.map((y) => (y.id === n.id ? n : y))); }, 'Contagem atualizada.')} className="px-2 py-1 rounded border border-white/10 hover:border-neon/40">↻ Atualizar</button>
                      <button onClick={() => { if (confirm(`Revogar a credencial de "${a.label}"? O token será apagado do cofre.`)) run(async () => { await req(`/api/supabase/accounts/${a.id}`, 'DELETE'); await load(); }, 'Credencial revogada.'); }} className="px-2 py-1 rounded border border-alert/30 text-alert hover:bg-alert/10">Revogar</button>
                    </div>}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="glass rounded-2xl p-5">
          <h2 className="font-display text-xs tracking-[.3em] text-neon/80 mb-4">ADICIONAR CONTA</h2>
          <div className="space-y-3 text-xs font-mono">
            <label className="flex flex-col gap-1">Nome<input value={form.label} placeholder="Conta pessoal" onChange={(e) => setForm({ ...form, label: e.target.value })} /></label>
            <label className="flex flex-col gap-1">Personal Access Token<input type="password" autoComplete="off" value={form.token} placeholder="sbp_…" onChange={(e) => setForm({ ...form, token: e.target.value })} /></label>
            <label className="flex flex-col gap-1">Limite de projetos do plano<input type="number" min={1} value={form.projectLimit} onChange={(e) => setForm({ ...form, projectLimit: Number(e.target.value) })} /></label>
            <button disabled={!owner || busy || !form.label || !form.token} onClick={() => run(async () => { await req('/api/supabase/accounts', 'POST', form); setForm({ label: '', token: '', projectLimit: 2 }); await load(); }, 'Conta validada e guardada no cofre.')} className="w-full py-2.5 rounded-lg border border-plasma/40 text-plasma hover:bg-plasma/10 disabled:opacity-30">Validar e guardar</button>
            <p className="text-[11px] text-slate-500 leading-relaxed">Gere o token em supabase.com/dashboard/account/tokens. Ele é validado na API do Supabase, cifrado (AES-256-GCM) e nunca volta ao navegador. Não cole tokens no chat.</p>
          </div>
        </section>
      </div>

      <section className="glass rounded-2xl p-5">
        <h2 className="font-display text-xs tracking-[.3em] text-neon/80 mb-4">VÍNCULO PROJETO → CONTA</h2>
        <div className="grid md:grid-cols-4 gap-3 text-xs font-mono items-end">
          <label className="flex flex-col gap-1">Projeto do bot<input value={bind.projectId} placeholder="barberflow" onChange={(e) => setBind({ ...bind, projectId: e.target.value })} /></label>
          <label className="flex flex-col gap-1">Conta Supabase<select value={bind.accountId} onChange={(e) => setBind({ ...bind, accountId: e.target.value, projectRef: '' })}>
            <option value="">—</option>{accounts.filter((a) => a.status === 'active').map((a) => <option key={a.id} value={a.id}>{a.label} ({a.projectCount}/{a.projectLimit})</option>)}</select></label>
          <label className="flex flex-col gap-1">Projeto Supabase<select value={bind.projectRef} onChange={(e) => setBind({ ...bind, projectRef: e.target.value })}>
            <option value="">—</option>{(projects[bind.accountId] ?? []).map((p) => <option key={p.ref} value={p.ref}>{p.name} · {p.region} · {p.status}</option>)}</select></label>
          <button disabled={busy || !bind.projectId || !bind.projectRef} onClick={() => run(async () => { await req('/api/bindings', 'POST', bind); setBindings(await req('/api/bindings')); }, 'Projeto vinculado.')} className="py-2.5 rounded-lg border border-acid/40 text-acid hover:bg-acid/10 disabled:opacity-30">Vincular / trocar conta</button>
        </div>
        {bindings.length > 0 && <table className="w-full font-mono text-xs mt-5"><thead className="text-slate-500 text-left"><tr><th className="py-2">Projeto</th><th>Conta</th><th>Ref Supabase</th><th>Desde</th></tr></thead>
          <tbody>{bindings.map((b) => <tr key={b.projectId} className="border-t border-white/5"><td className="py-2 text-white">{b.projectId}</td><td className="text-plasma">{label(b.accountId)}</td><td>{b.projectRef}</td><td className="text-slate-500">{new Date(b.boundAt).toLocaleString('pt-BR')}</td></tr>)}</tbody></table>}
      </section>
    </div>
  );
}
