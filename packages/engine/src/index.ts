import type { Approval, AutonomyMode, Environment, Operation, OperationKind, PolicyRule, Provider, SystemState } from '@uob/contracts';
import { agentFor, AGENTS, auditTask, type AuditVerdict } from './agents';
import { consumeApproval, createApproval, evaluate, redact, sha256 } from '@uob/security';

/* ───────── Contratos ───────── */
export type StepStatus = 'pending' | 'awaiting_approval' | 'running' | 'done' | 'failed' | 'blocked';
export type TaskState = 'running' | 'awaiting_approval' | 'done' | 'failed' | 'cancelled' | 'intervention_required';

export interface Evidence { at: number; tool: string; summary: string; hash: string }
export interface Step {
  id: string; tool: string; params: Record<string, unknown>; dependsOn: string[];
  status: StepStatus; attempts: number; maxAttempts: number; opId: string; key: string;
  agent?: string; risk?: string; reason?: string; approval?: Approval; approved?: boolean; /** Coberta por "Aprovar o plano inteiro" (nunca vale para R4). */ preApproved?: boolean;
  startedAt?: number; nextAt?: number; waitUntil?: number; unconfirmed?: boolean;
  result?: unknown; error?: string; intervention?: boolean; evidence: Evidence[];
}
export interface Task {
  id: string; title: string; orgId: string; createdAt: number; updatedAt: number; state: TaskState;
  steps: Step[]; leaseUntil?: number; deadLetter?: boolean; origin?: string; proposed?: boolean; notified?: string[]; archived?: boolean;
  /** "Aprovar o plano inteiro": o dono leu o plano e aprovou todas as etapas que faltam, por tempo limitado. */
  planApproval?: { by: string; at: number; until: number };
  pendingAudit: { action: string; resource: string; result: 'ok' | 'denied' | 'error' }[];
  audit?: AuditVerdict;
}
export interface StepInfo { key: string; attempt: number; startedAt: number }
export type CheckResult = { state: 'done'; result: unknown } | { state: 'pending' } | { state: 'absent' };
export interface Tool {
  id: string; label: string; kind: OperationKind; provider: Provider; environment: Environment;
  params: string; // descrição legível dos parâmetros
  timeoutMs?: number; maxWaitMs?: number;
  agent?: string; // agente especialista responsável (padrão: tabela AGENTS)
  validate(p: Record<string, unknown>): string | null;
  resource(p: Record<string, unknown>): string;
  run(p: Record<string, unknown>, s: StepInfo): Promise<unknown>;
  /** Consulta o estado REMOTO. Obrigatório para ferramentas que alteram algo: é chamada antes de qualquer repetição. */
  check?(p: Record<string, unknown>, s: StepInfo): Promise<CheckResult>;
  verify(p: Record<string, unknown>, result: unknown, s: StepInfo): Promise<boolean>;
}
export type Registry = Record<string, Tool>;
export * from './agents';

export interface Deps {
  tools: Registry; now?: () => number; budgetMs?: number; concurrency?: number;
  state: () => Promise<SystemState>; mode: AutonomyMode; rules: PolicyRule[];
  save: (t: Task) => Promise<void>;
}

const READ_KINDS: OperationKind[] = ['read', 'analyze', 'logs.read'];
export const isMutating = (t: Tool) => !READ_KINDS.includes(t.kind);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const hashOf = (v: unknown) => sha256(JSON.stringify(v) ?? '');


/** Referência a resultado de etapa anterior: "{{s2.ref}}". Resolvida só na execução, depois que a etapa citada termina. */
const PH = /^\{\{([\w-]{1,40})\.([A-Za-z][\w]{0,30})\}\}$/;
const phDummy = (field: string) => (field === 'ref' ? 'abcdefghij0123456789' : /url$/i.test(field) ? 'https://exemplo.workers.dev' : 'x1y2z3');
const probeParams = (p: Record<string, unknown>) => Object.fromEntries(Object.entries(p).map(([k, v]) => [k, typeof v === 'string' && PH.test(v) ? phDummy(PH.exec(v)![2]!) : v]));
function resolveParams(task: Task, s: Step): string | null {
  for (const [k, v] of Object.entries(s.params)) {
    const m = typeof v === 'string' ? PH.exec(v) : null; if (!m) continue;
    const src = task.steps.find((x) => x.id === m[1]);
    const val = src && s.dependsOn.includes(src.id) && src.status === 'done' && src.result && typeof src.result === 'object' ? (src.result as Record<string, unknown>)[m[2]!] : undefined;
    if (typeof val !== 'string' && typeof val !== 'number') return `Não consegui ler "${m[2]}" do resultado da etapa ${m[1]}.`;
    s.params[k] = val;
  }
  return null;
}

/* ───────── Criação e validação do plano (DAG) ───────── */
export interface StepSpec { id: string; tool: string; params?: Record<string, unknown>; dependsOn?: string[]; maxAttempts?: number }

export function validatePlan(specs: StepSpec[], tools: Registry): string[] {
  const errs: string[] = [];
  if (!specs.length) return ['O plano não tem etapas.'];
  if (specs.length > 20) return ['Máximo de 20 etapas por tarefa.'];
  const ids = new Set<string>();
  for (const s of specs) {
    if (!/^[\w-]{1,40}$/.test(s.id ?? '')) errs.push(`Id de etapa inválido: ${s.id}`);
    if (ids.has(s.id)) errs.push(`Id repetido: ${s.id}`);
    ids.add(s.id);
    const t = tools[s.tool];
    if (!t) { errs.push(`Ferramenta desconhecida: ${s.tool}`); continue; }
    for (const v of Object.values(s.params ?? {})) { const m = typeof v === 'string' ? PH.exec(v) : null; if (m && !(s.dependsOn ?? []).includes(m[1]!)) errs.push(`${s.id}: a referência {{${m[1]}.${m[2]}}} exige dependsOn: ["${m[1]}"]`); }
    const e = t.validate(probeParams(s.params ?? {}));
    if (e) errs.push(`${s.id}: ${e}`);
  }
  const mut = new Map<string, number>();
  for (const s of specs) { const t = tools[s.tool]; if (!t) continue; const a = agentFor(t); if (!a) { errs.push(`Nenhum agente habilitado para ${s.tool}.`); continue; } if (isMutating(t)) mut.set(a, (mut.get(a) ?? 0) + 1); }
  for (const [a, n] of mut) { const max = AGENTS.find((x) => x.id === a)!.maxMutating; if (n > max) errs.push(`O agente ${a} pode alterar no máximo ${max} coisa(s) por tarefa (o plano pede ${n}).`); }
  for (const s of specs) for (const d of s.dependsOn ?? []) if (!ids.has(d)) errs.push(`${s.id} depende de etapa inexistente: ${d}`);
  if (!errs.length) { // ciclos: remoção de nós sem dependências pendentes
    const left = new Map(specs.map((s) => [s.id, new Set(s.dependsOn ?? [])]));
    let moved = true;
    while (moved && left.size) { moved = false; for (const [id, d] of [...left]) if (![...d].some((x) => left.has(x))) { left.delete(id); moved = true; } }
    if (left.size) errs.push(`Dependência circular entre: ${[...left.keys()].join(', ')}`);
  }
  return errs;
}

export function createTask(title: string, orgId: string, specs: StepSpec[], tools: Registry, origin?: string, now = Date.now()): Task {
  const errs = validatePlan(specs, tools);
  if (errs.length) throw new Error(errs.join(' '));
  const id = crypto.randomUUID();
  return { id, title: title.slice(0, 120), orgId, createdAt: now, updatedAt: now, state: 'running', origin, pendingAudit: [],
    steps: specs.map((s) => ({ id: s.id, tool: s.tool, params: s.params ?? {}, dependsOn: s.dependsOn ?? [], status: 'pending', attempts: 0, agent: agentFor(tools[s.tool]!),
      maxAttempts: Math.min(5, Math.max(1, s.maxAttempts ?? 3)), opId: crypto.randomUUID(), key: `${id}:${s.id}`, evidence: [] })) };
}

export function stepOperation(task: Task, step: Step, tool: Tool): Operation {
  const p = step.params;
  return { id: step.opId, kind: tool.kind, provider: tool.provider, environment: tool.environment, orgId: task.orgId,
    projectId: String(p.repo ?? p.projectRef ?? 'default'), resource: tool.resource(p), params: p };
}

/* ───────── Ações do proprietário ───────── */
export async function approveStep(task: Task, stepId: string, tools: Registry, ownerId: string, ttlMs = 15 * 60_000): Promise<void> {
  const s = task.steps.find((x) => x.id === stepId);
  if (!s || s.status !== 'awaiting_approval') throw new Error('Essa etapa não está aguardando aprovação.');
  s.approval = await createApproval(stepOperation(task, s, tools[s.tool]!), { id: ownerId, kind: 'owner', strongAuth: true }, ttlMs);
  s.status = 'pending'; task.state = 'running';
  task.pendingAudit.push({ action: `engine.approve:${s.tool}`, resource: `${task.id}/${s.id}`, result: 'ok' });
}
/** Aprova de uma vez todas as etapas que ainda não rodaram. O plano não muda depois de criado (só as referências {{sN.x}} viram valores reais),
 *  a política continua sendo avaliada em cada etapa (deny continua negando) e etapas R4 sempre pedem aprovação própria. Vale por `ttlMs`. */
export function approvePlan(task: Task, ownerId: string, now = Date.now(), ttlMs = 2 * 3600_000): number {
  if (task.proposed) throw new Error('Aceite a proposta antes de aprovar o plano.');
  if (!['running', 'awaiting_approval'].includes(task.state)) throw new Error('Este plano não está em andamento.');
  const left = task.steps.filter((s) => s.status === 'pending' || s.status === 'awaiting_approval');
  if (!left.length) throw new Error('Não há etapas para aprovar.');
  for (const s of left) { s.preApproved = true; if (s.status === 'awaiting_approval') s.status = 'pending'; }
  task.planApproval = { by: ownerId, at: now, until: now + ttlMs }; task.state = 'running';
  task.pendingAudit.push({ action: 'engine.approve.plan', resource: `${task.id}: ${left.map((s) => `${s.id}:${s.tool}`).join(', ')}`.slice(0, 300), result: 'ok' });
  return left.length;
}
export function rejectStep(task: Task, stepId: string, reason = 'Rejeitada pelo proprietário.'): void {
  const s = task.steps.find((x) => x.id === stepId);
  if (!s || !['awaiting_approval', 'pending'].includes(s.status)) throw new Error('Etapa não pode ser rejeitada agora.');
  s.status = 'failed'; s.error = reason;
  task.pendingAudit.push({ action: `engine.reject:${s.tool}`, resource: `${task.id}/${s.id}`, result: 'denied' });
  settle(task);
}
export function cancelTask(task: Task): void {
  for (const s of task.steps) if (!['done', 'failed'].includes(s.status)) { s.status = 'blocked'; s.error = 'Tarefa cancelada.'; }
  task.state = 'cancelled';
  task.pendingAudit.push({ action: 'engine.cancel', resource: task.id, result: 'ok' });
}

/** Dead-letter: reprocessa uma tarefa que falhou. Etapas falhas/bloqueadas voltam à fila e exigem NOVA aprovação (a anterior já foi consumida). */
export function retryFailed(task: Task): void {
  if (!['failed', 'intervention_required'].includes(task.state)) throw new Error('Só tarefas que falharam ou pedem intervenção podem ser reprocessadas.');
  for (const s of task.steps) if (['failed', 'blocked', 'running'].includes(s.status)) {
    s.status = 'pending'; s.attempts = 0; s.error = undefined; s.intervention = false; s.approval = undefined; s.approved = false; s.preApproved = false; s.unconfirmed = false; s.nextAt = undefined; s.waitUntil = undefined; s.startedAt = undefined; s.opId = crypto.randomUUID(); s.key = `${task.id}:${s.id}:r${Date.now().toString(36)}`;
  }
  task.state = 'running'; task.deadLetter = false;
  task.pendingAudit.push({ action: 'engine.reprocessar', resource: task.id, result: 'ok' });
}

/* ───────── Execução ───────── */
const RECOVERABLE = /\b(5\d\d|429|timeout|timed out|ECONN\w*|rate.?limit|temporar\w*|network)\b/i;
class Timeout extends Error {}
const withTimeout = <T>(p: Promise<T>, ms: number): Promise<T> =>
  Promise.race([p, new Promise<T>((_, rej) => setTimeout(() => rej(new Timeout(`timeout após ${ms}ms`)), ms))]);

function settle(task: Task): void {
  if (task.state === 'cancelled') return;
  const st = task.steps.map((s) => s.status);
  if (st.every((s) => s === 'done')) { task.state = 'done'; task.audit = auditTask(task); if (!task.audit.ok) task.pendingAudit.push({ action: 'auditor.falha', resource: `${task.id}: ${task.audit.findings.filter((x) => x.level === 'falha').length} achado(s)`, result: 'error' }); }
  else if (st.includes('failed')) { task.state = task.steps.some((s) => s.intervention) ? 'intervention_required' : 'failed'; task.deadLetter = true; for (const s of task.steps) if (['pending', 'awaiting_approval'].includes(s.status)) { s.status = 'blocked'; s.error ??= 'Bloqueada por falha anterior.'; } }
  else if (st.includes('running') || st.includes('pending')) task.state = 'running';
  else if (st.includes('awaiting_approval')) task.state = 'awaiting_approval';
}

async function finishStep(task: Task, s: Step, tool: Tool, result: unknown, info: StepInfo, now: number) {
  if (!(await tool.verify(s.params, result, info))) throw new Error('A verificação do resultado falhou: o estado remoto não confere.');
  const summary = redact(JSON.stringify(result) ?? '').slice(0, 400);
  s.evidence.push({ at: now, tool: tool.id, summary, hash: await hashOf(result) });
  s.result = JSON.parse(redact(JSON.stringify(result ?? null)));
  s.status = 'done'; s.error = undefined; s.unconfirmed = false;
  task.pendingAudit.push({ action: `engine.step:${tool.id}`, resource: `${task.id}/${s.id}`, result: 'ok' });
}

async function runStep(task: Task, s: Step, d: Deps): Promise<void> {
  const now = d.now ?? Date.now;
  const tool = d.tools[s.tool];
  if (!tool) { s.status = 'failed'; s.error = `Ferramenta desabilitada ou inexistente: ${s.tool}.`; return; }
  const info = (): StepInfo => ({ key: s.key, attempt: s.attempts, startedAt: s.startedAt ?? now() });
  try {
    // 1. Política (kill switch + risco). Nada executa sem passar por aqui.
    if (s.status !== 'running') {
      const phErr = resolveParams(task, s) ?? tool.validate(s.params); // referências viram valores reais ANTES da política e da aprovação; depois revalida
      if (phErr) { s.status = 'failed'; s.error = phErr; return; }
      const dec = evaluate(stepOperation(task, s, tool), { actor: { id: 'orchestrator', kind: 'orchestrator' }, state: await d.state(), mode: d.mode, rules: d.rules, now: now() });
      s.risk = dec.risk; s.reason = dec.reason;
      if (dec.outcome === 'deny') { s.status = 'failed'; s.error = dec.reason; task.pendingAudit.push({ action: `engine.negado:${tool.id}`, resource: `${task.id}/${s.id}`, result: 'denied' }); return; }
      if (dec.outcome === 'require_approval' && !s.approved && s.preApproved && dec.risk !== 'R4' && (task.planApproval?.until ?? 0) > now()) {
        s.approved = true; task.pendingAudit.push({ action: `engine.approve.plan:${tool.id}`, resource: `${task.id}/${s.id}`, result: 'ok' }); // coberta pela aprovação do plano inteiro
      }
      if (dec.outcome === 'require_approval' && !s.approved) {
        const ok = s.approval ? await consumeApproval(s.approval, stepOperation(task, s, tool), now()) : { ok: false, reason: '' };
        if (!ok.ok) {
          if (s.approval) s.error = ok.reason;
          s.approval = undefined; s.status = 'awaiting_approval'; return;
        }
        s.approved = true;
      }
      s.status = 'running'; s.startedAt = now(); s.attempts += 1; await d.save(task);
    } else {
      // 2. Etapa que já estava em andamento (timeout, queda do Worker, deploy longo): CONSULTAR o remoto antes de repetir.
      if (s.nextAt && s.nextAt > now()) return;
      if (!tool.check) { s.status = 'failed'; s.intervention = true; s.error = 'Execução interrompida e a ferramenta não permite confirmar o estado remoto: intervenção necessária.'; return; }
      const c = await tool.check(s.params, info());
      if (c.state === 'done') return void (await finishStep(task, s, tool, c.result, info(), now()));
      if (c.state === 'pending') {
        s.waitUntil ??= now() + (tool.maxWaitMs ?? 15 * 60_000);
        if (now() > s.waitUntil) throw new Error('Tempo máximo de espera esgotado.');
        s.nextAt = now() + 8_000; return;
      }
      if (s.attempts >= s.maxAttempts) throw new Error('Tentativas esgotadas.');
      s.attempts += 1; s.unconfirmed = false;
    }
    // 3. Execução com timeout. Estourar o tempo NÃO prova falha: marca como não confirmada.
    let result: unknown;
    try { result = await withTimeout(tool.run(s.params, info()), tool.timeoutMs ?? 25_000); }
    catch (e) {
      if (e instanceof Timeout) { s.unconfirmed = true; s.nextAt = now() + 2_000; return; }
      throw e;
    }
    if (tool.check) { // ferramentas assíncronas (ex.: deploy) confirmam pelo estado remoto
      const c = await tool.check(s.params, info());
      if (c.state === 'pending') { s.waitUntil = now() + (tool.maxWaitMs ?? 15 * 60_000); s.nextAt = now() + 8_000; s.result = result; return; }
      if (c.state === 'done') result = c.result;
    }
    await finishStep(task, s, tool, result, info(), now());
  } catch (e) {
    const msg = redact(String((e as Error).message)).slice(0, 300);
    s.error = msg;
    const retry = RECOVERABLE.test(msg) && s.attempts < s.maxAttempts;
    if (retry) { s.status = 'running'; s.nextAt = now() + 2 ** s.attempts * 1_000; s.unconfirmed = true; }
    else { s.status = 'failed'; task.pendingAudit.push({ action: `engine.falha:${tool.id}`, resource: `${task.id}/${s.id}: ${msg}`.slice(0, 200), result: 'error' }); }
  }
}

/** Avança a tarefa o máximo possível dentro do orçamento de tempo. Seguro para ser chamado repetidamente (retomada). */
export async function tick(task: Task, d: Deps): Promise<Task> {
  const now = d.now ?? Date.now;
  if (['done', 'failed', 'cancelled'].includes(task.state)) return task;
  if (task.proposed) return task; // proposta de agente: nada executa (nem pelo cron) até o dono aceitar
  if (task.leaseUntil && task.leaseUntil > now()) return task; // outra execução está cuidando
  task.leaseUntil = now() + 60_000; task.updatedAt = now();
  const t0 = now();
  try {
    if ((await d.state()) !== 'ACTIVE') {
      task.state = 'intervention_required';
      task.pendingAudit.push({ action: 'engine.pausado', resource: task.id, result: 'denied' });
      return task;
    }
    if (task.state === 'intervention_required') task.state = 'running';
    for (let round = 0; round < 50 && now() - t0 < (d.budgetMs ?? 20_000); round++) {
      const byId = new Map(task.steps.map((s) => [s.id, s]));
      for (const s of task.steps) if (s.status === 'pending' && s.dependsOn.some((x) => ['failed', 'blocked'].includes(byId.get(x)!.status))) { s.status = 'blocked'; s.error = 'Dependência falhou.'; }
      const ready = task.steps.filter((s) => (s.status === 'pending' && s.dependsOn.every((x) => byId.get(x)!.status === 'done')) || (s.status === 'running' && (!s.nextAt || s.nextAt <= now())));
      if (!ready.length) break;
      // paralelismo só entre etapas independentes, com limite de concorrência
      const batch = ready.slice(0, d.concurrency ?? 3);
      await Promise.all(batch.map((s) => runStep(task, s, d)));
      settle(task); await d.save(task);
      if (task.state !== 'running') break;
      // etapas aguardando relógio (retry/espera): se nada está pronto agora, para e deixa o cron retomar
      if (!task.steps.some((s) => s.status === 'pending' || (s.status === 'running' && (!s.nextAt || s.nextAt <= now())))) {
        const next = Math.min(...task.steps.filter((s) => s.status === 'running' && s.nextAt).map((s) => s.nextAt!));
        if (Number.isFinite(next) && next - now() < 3_000 && now() - t0 < (d.budgetMs ?? 20_000)) { await sleep(next - now() + 5); continue; }
        break;
      }
    }
    settle(task);
  } finally { task.leaseUntil = undefined; task.updatedAt = now(); await d.save(task); }
  return task;
}
