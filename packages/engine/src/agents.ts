import type { Task, Tool } from './index';

/** Agentes especialistas: papéis com ferramentas permitidas e teto de etapas que alteram algo. Instanciados só quando o plano precisa deles.
 *  Um agente nunca aprova, nunca muda política e nunca amplia as próprias permissões: quem decide é o motor (políticas) e o dono (aprovações). */
export interface AgentDef { id: string; label: string; role: string; tools: string[]; providers?: string[]; maxMutating: number }
export const AGENTS: AgentDef[] = [
  { id: 'discovery', label: 'Discovery', role: 'Lê o estado real dos serviços antes de planejar.', tools: ['github.repo.read', 'supabase.migrations.status', 'cloudflare.url', 'cloudflare.workers.list', 'cloudflare.deployments', 'cloudflare.kv.list', 'cloudflare.zones', 'cloudflare.dns.list', 'cloudflare.worker.logs', 'supabase.logs'], maxMutating: 0 },
  { id: 'developer', label: 'Developer', role: 'Cria branches, grava arquivos e abre Pull Requests.', tools: ['github.repo.create', 'project.scaffold', 'project.generate', 'site.test.save', 'github.branch.create', 'github.file.put', 'github.pr.open'], maxMutating: 8 },
  { id: 'github', label: 'GitHub', role: 'Configura integrações do repositório (runner, navegador).', tools: ['github.runner.install'], maxMutating: 2 },
  { id: 'database', label: 'Database', role: 'Aplica migrations versionadas.', tools: ['supabase.project.create', 'supabase.schema.apply', 'supabase.migrations.apply', 'supabase.auth.urls'], maxMutating: 4 },
  { id: 'cloud', label: 'Cloud', role: 'Publica na Cloudflare e ajusta DNS (com aprovação).', tools: ['github.deploy', 'project.deploy', 'project.pipeline', 'site.promote', 'site.rollback', 'cloudflare.dns.upsert'], maxMutating: 4 },
  { id: 'secrets', label: 'Chaves', role: 'Leva as chaves do Supabase para os secrets do GitHub e do Worker, sem passar por arquivo ou chat (com aprovação).', tools: ['project.secrets.sync', 'cloudflare.worker.secrets.sync'], maxMutating: 2 },
  { id: 'registry', label: 'Registro', role: 'Anota o app no Registro de Apps (só dados públicos, nunca segredos).', tools: ['app.registry.upsert'], maxMutating: 1 },
  { id: 'qa', label: 'QA', role: 'Verifica antes de publicar (código, prévia e navegador), roda testes e build em ambiente isolado.', tools: ['runner.run', 'browser.read', 'site.check'], maxMutating: 6 },
  { id: 'browser', label: 'Browser', role: 'Age em páginas (cliques e formulários) em domínios autorizados.', tools: ['browser.act'], maxMutating: 3 },
  { id: 'local', label: 'Local Execution', role: 'Pede ao executor local (PowerShell) comandos da allowlist.', tools: [], providers: ['local'], maxMutating: 4 },
  // Papéis consultivos: não executam ferramentas.
  { id: 'architect', label: 'Architect', role: 'Define arquitetura e plano (consultivo).', tools: [], maxMutating: 0 },
  { id: 'security', label: 'Security', role: 'Varre segredos e regras do banco e pede a revisão de uma segunda IA antes de publicar (só leitura).', tools: ['security.scan', 'code.review'], maxMutating: 0 },
  { id: 'recovery', label: 'Recovery', role: 'Reprocessa tarefas em dead-letter (ação do dono).', tools: [], maxMutating: 0 },
  { id: 'auditor', label: 'Auditor', role: 'Confere evidências de tarefas concluídas, sem confiar no executor.', tools: [], maxMutating: 0 },
];
export const agentFor = (t: Tool): string | undefined => t.agent ?? AGENTS.find((a) => a.tools.includes(t.id) || a.providers?.includes(t.provider))?.id;

export interface AuditFinding { step?: string; level: 'falha' | 'aviso'; msg: string }
export interface AuditVerdict { at: number; ok: boolean; findings: AuditFinding[] }

/** Auditor: verifica só o que está registrado (estado, evidência, aprovações, origem). Não depende da declaração do executor. */
export function auditTask(task: Task, now = Date.now()): AuditVerdict {
  const f: AuditFinding[] = []; const byId = new Map(task.steps.map((s) => [s.id, s]));
  if (task.origin?.startsWith('agent:') && (task.proposed || !task.pendingAudit.some((a) => a.action === 'task.accept'))) f.push({ level: 'falha', msg: 'Tarefa de agente executou sem aceite registrado do dono.' });
  for (const s of task.steps) {
    if (s.status !== 'done') continue;
    if (!s.evidence.length || !s.evidence[0]!.hash) f.push({ step: s.id, level: 'falha', msg: 'Etapa concluída sem evidência.' });
    if (s.dependsOn.some((d) => byId.get(d)?.status !== 'done')) f.push({ step: s.id, level: 'falha', msg: 'Etapa concluída com dependência não concluída.' });
    if (s.risk === 'R4' && !s.approved) f.push({ step: s.id, level: 'falha', msg: 'R4 executada sem aprovação específica.' });
    if (s.risk === 'R3' && !s.approved) f.push(s.reason?.startsWith('Coberta pela política') ? { step: s.id, level: 'aviso', msg: `R3 liberada por política (${s.reason}).` } : { step: s.id, level: 'falha', msg: 'R3 executada sem aprovação nem política que a cubra.' });
    if (!s.agent) f.push({ step: s.id, level: 'aviso', msg: 'Etapa sem agente atribuído.' });
  }
  return { at: now, ok: !f.some((x) => x.level === 'falha'), findings: f };
}
