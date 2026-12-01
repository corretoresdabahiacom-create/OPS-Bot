import { useEffect, useState } from 'react';
import { api } from './api';
import { Card } from './Admin';

interface A { id: string; label: string; role: string; tools: string[]; steps: number; maxMutating: number }
interface V { id: string; title: string; ok: boolean; findings: { level: string; msg: string }[] }

/** Agentes especialistas e vereditos do Auditor, com dados reais das tarefas. */
export function Agents() {
  const [d, setD] = useState<{ agents: A[]; audits: V[] } | null>(null); const [err, setErr] = useState('');
  useEffect(() => { api<{ agents: A[]; audits: V[] }>('/api/agents').then(setD).catch((e) => setErr((e as Error).message)); }, []);
  return (
    <Card title="AGENTES ESPECIALISTAS" className="lg:col-span-2">
      <p className="font-mono text-[11px] text-slate-500 mb-3">Cada etapa de uma tarefa é atribuída a um agente, com ferramentas e teto de alterações por tarefa. Nenhum agente aprova nada nem amplia as próprias permissões. O Auditor confere as evidências de cada tarefa concluída pelo que está registrado, sem confiar no executor.</p>
      {err && <p role="alert" className="font-mono text-xs text-alert">✕ {err}</p>}
      {d?.agents.map((a) => (
        <div key={a.id} className="font-mono text-xs border-t border-white/5 py-2">
          <span className="text-neon">{a.label}</span> <span className="text-slate-500">· {a.steps} etapa(s) · teto {a.maxMutating} alteração(ões)</span>
          <div className="text-slate-400">{a.role}{a.tools.length ? ` Ferramentas: ${a.tools.join(', ')}` : ''}</div>
        </div>))}
      {!!d?.audits.length && <div className="mt-3 font-mono text-xs"><div className="text-slate-500 mb-1">ÚLTIMOS VEREDITOS DO AUDITOR</div>
        {d.audits.map((v) => <div key={v.id} className={v.ok ? 'text-acid/80' : 'text-red-400'}>{v.ok ? '✓' : '✕'} {v.title}{v.findings.map((f, i) => <div key={i} className="text-slate-400 pl-3">· {f.level}: {f.msg}</div>)}</div>)}</div>}
    </Card>
  );
}
