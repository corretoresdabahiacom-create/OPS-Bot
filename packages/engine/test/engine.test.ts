import { describe, expect, it } from 'vitest';
import { approvePlan, approveStep, auditTask, cancelTask, createTask, rejectStep, tick, validatePlan, type Deps, type Registry, type Tool } from '../src/index';

const mk = (id: string, o: Partial<Tool> & { log?: string[] } = {}): Tool => ({
  id, label: id, kind: 'read', provider: 'system', environment: 'development', agent: 'developer', params: '', validate: () => null, resource: () => id,
  run: async () => { o.log?.push(`run:${id}`); return { ok: id }; }, verify: async () => true, ...o,
});
const reg = (...t: Tool[]): Registry => Object.fromEntries(t.map((x) => [x.id, x]));
const deps = (tools: Registry, extra: Partial<Deps> = {}): Deps => ({ tools, state: async () => 'ACTIVE', mode: 'conservative', rules: [], save: async () => {}, budgetMs: 3000, ...extra });

describe('plano (DAG)', () => {
  const tools = reg(mk('a'), mk('b'));
  it('rejeita ciclo, dependência inexistente, ferramenta desconhecida e id repetido', () => {
    expect(validatePlan([{ id: 'x', tool: 'a', dependsOn: ['y'] }, { id: 'y', tool: 'b', dependsOn: ['x'] }], tools).join()).toMatch(/circular/);
    expect(validatePlan([{ id: 'x', tool: 'a', dependsOn: ['z'] }], tools).join()).toMatch(/inexistente/);
    expect(validatePlan([{ id: 'x', tool: 'nope' }], tools).join()).toMatch(/desconhecida/);
    expect(validatePlan([{ id: 'x', tool: 'a' }, { id: 'x', tool: 'a' }], tools).join()).toMatch(/repetido/);
    expect(validatePlan([], tools)).toHaveLength(1);
  });
  it('valida parâmetros pela ferramenta', () => {
    const t = reg(mk('v', { validate: (p) => (p.n ? null : 'n obrigatório') }));
    expect(() => createTask('x', 'o', [{ id: 's', tool: 'v' }], t)).toThrow(/n obrigatório/);
  });
});

describe('execução', () => {
  it('respeita dependências e executa leituras sem aprovação', async () => {
    const log: string[] = [];
    const tools = reg(mk('a', { log }), mk('b', { log }), mk('c', { log }));
    const t = createTask('t', 'o', [{ id: '3', tool: 'c', dependsOn: ['1', '2'] }, { id: '1', tool: 'a' }, { id: '2', tool: 'b', dependsOn: ['1'] }], tools);
    await tick(t, deps(tools));
    expect(t.state).toBe('done');
    expect(log).toEqual(['run:a', 'run:b', 'run:c']);
    expect(t.steps.every((s) => s.evidence.length === 1 && s.evidence[0]!.hash.length === 64)).toBe(true);
  });
  it('alteração exige aprovação, que é de uso único e presa aos parâmetros', async () => {
    const log: string[] = [];
    const tools = reg(mk('w', { kind: 'branch.create', log }));
    const t = createTask('t', 'o', [{ id: 'w', tool: 'w', params: { branch: 'x' } }], tools);
    await tick(t, deps(tools));
    expect(t.state).toBe('awaiting_approval'); expect(log).toEqual([]);
    await approveStep(t, 'w', tools, 'owner1');
    t.steps[0]!.params = { branch: 'OUTRA' }; // adulteração depois da aprovação
    await tick(t, deps(tools));
    expect(log).toEqual([]); expect(t.steps[0]!.status).toBe('awaiting_approval'); expect(t.steps[0]!.error).toMatch(/Parâmetros alterados/);
    t.steps[0]!.params = { branch: 'x' };
    await approveStep(t, 'w', tools, 'owner1');
    await tick(t, deps(tools));
    expect(t.state).toBe('done'); expect(log).toEqual(['run:w']);
  });
  it('kill switch bloqueia tudo; política deny falha a etapa', async () => {
    const tools = reg(mk('a'), mk('d', { kind: 'database.delete' }));
    const t = createTask('t', 'o', [{ id: 'a', tool: 'a' }], tools);
    await tick(t, deps(tools, { state: async () => 'PAUSED' }));
    expect(t.state).toBe('intervention_required'); expect(t.steps[0]!.status).toBe('pending');
    const t2 = createTask('t', 'o', [{ id: 'd', tool: 'd' }], tools);
    await tick(t2, deps(tools, { rules: [{ id: 'no', effect: 'deny', kinds: ['database.delete'] }] }));
    expect(t2.state).toBe('failed'); expect(t2.deadLetter).toBe(true);
  });
  it('falha bloqueia dependentes e rejeição cancela o resto', async () => {
    const tools = reg(mk('bad', { run: async () => { throw new Error('quebrou de vez'); } }), mk('ok'));
    const t = createTask('t', 'o', [{ id: 'a', tool: 'bad' }, { id: 'b', tool: 'ok', dependsOn: ['a'] }], tools);
    await tick(t, deps(tools));
    expect(t.steps.map((s) => s.status)).toEqual(['failed', 'blocked']);
    const w = reg(mk('w', { kind: 'file.write' }));
    const t2 = createTask('t', 'o', [{ id: 'w', tool: 'w' }], w);
    await tick(t2, deps(w)); rejectStep(t2, 'w');
    expect(t2.state).toBe('failed');
    const t3 = createTask('t', 'o', [{ id: 'w', tool: 'w' }], w); cancelTask(t3); expect(t3.state).toBe('cancelled');
  });
  it('verificação falsa não é sucesso', async () => {
    const tools = reg(mk('a', { verify: async () => false }));
    const t = createTask('t', 'o', [{ id: 'a', tool: 'a' }], tools);
    await tick(t, deps(tools));
    expect(t.steps[0]!.status).toBe('failed'); expect(t.steps[0]!.error).toMatch(/verificação/);
  });
  it('redige segredos nas evidências', async () => {
    const tools = reg(mk('a', { run: async () => ({ k: 'sbp_' + 'x'.repeat(40) }) }));
    const t = createTask('t', 'o', [{ id: 'a', tool: 'a' }], tools);
    await tick(t, deps(tools));
    expect(JSON.stringify(t)).not.toContain('sbp_' + 'x'.repeat(40));
  });
});

describe('recuperação e idempotência', () => {
  it('erro temporário: consulta o remoto antes de repetir e não duplica', async () => {
    let remote = 0, calls = 0;
    const tools = reg(mk('w', { kind: 'deploy', environment: 'development',
      run: async () => { calls++; remote++; if (calls === 1) throw new Error('HTTP 503 temporário'); return { n: remote }; },
      check: async () => (remote ? { state: 'done', result: { n: remote } } : { state: 'absent' }) }));
    const t = createTask('t', 'o', [{ id: 'w', tool: 'w' }], tools);
    let clock = 1_000_000;
    const d = deps(tools, { now: () => clock, rules: [{ id: 'ok', effect: 'allow', kinds: ['deploy'] }], mode: 'advanced' });
    await approveStep(t, 'w', tools, 'o').catch(() => {});
    await tick(t, d);
    expect(t.steps[0]!.status).toBe('running'); expect(calls).toBe(1);
    clock += 10_000; await tick(t, d);
    expect(t.state).toBe('done'); expect(calls).toBe(1); // o remoto já tinha o efeito: não repetiu
  });
  it('timeout não presume sucesso nem falha: confirma pelo estado remoto', async () => {
    let applied = 0, runs = 0;
    const tools = reg(mk('w', { kind: 'file.write', timeoutMs: 20, run: () => new Promise(() => { runs++; applied++; }), check: async () => (applied ? { state: 'done', result: { applied } } : { state: 'absent' }) }));
    const t = createTask('t', 'o', [{ id: 'w', tool: 'w' }], tools);
    let clock = 5_000_000; const d = deps(tools, { now: () => clock });
    await tick(t, d); await approveStep(t, 'w', tools, 'o'); await tick(t, d);
    expect(t.steps[0]!.unconfirmed).toBe(true); expect(t.state).toBe('running');
    clock += 5_000; await tick(t, d);
    expect(t.state).toBe('done'); expect(runs).toBe(1);
  });
  it('ferramenta sem check, interrompida: pede intervenção em vez de repetir', async () => {
    const tools = reg(mk('w', { kind: 'file.write' }));
    const t = createTask('t', 'o', [{ id: 'w', tool: 'w' }], tools);
    t.steps[0]!.status = 'running'; t.steps[0]!.attempts = 1; t.steps[0]!.approved = true;
    await tick(t, deps(tools));
    expect(t.state).toBe('intervention_required'); expect(t.steps[0]!.error).toMatch(/intervenção/);
  });
  it('operação longa (deploy): fica pendente, retoma depois e conclui', async () => {
    let phase = 0;
    const tools = reg(mk('dep', { kind: 'deploy', check: async () => (phase < 2 ? { state: 'pending' } : { state: 'done', result: { url: 'u' } }) }));
    const t = createTask('t', 'o', [{ id: 'dep', tool: 'dep' }], tools);
    let clock = 9_000_000; const d = deps(tools, { now: () => clock });
    await tick(t, d); await approveStep(t, 'dep', tools, 'o'); await tick(t, d);
    expect(t.steps[0]!.status).toBe('running');
    phase = 2; clock += 9_000; await tick(t, d);
    expect(t.state).toBe('done');
  });
  it('lease evita execução concorrente da mesma tarefa', async () => {
    const log: string[] = []; const tools = reg(mk('a', { log }));
    const t = createTask('t', 'o', [{ id: 'a', tool: 'a' }], tools);
    t.leaseUntil = Date.now() + 30_000;
    await tick(t, deps(tools)); expect(log).toEqual([]);
  });
  it('paralelismo apenas entre etapas independentes', async () => {
    const order: string[] = [];
    const slow = (id: string, ms: number) => mk(id, { run: async () => { order.push(`s:${id}`); await new Promise((r) => setTimeout(r, ms)); order.push(`e:${id}`); return 1; } });
    const tools = reg(slow('a', 40), slow('b', 5), mk('c', { log: order }));
    const t = createTask('t', 'o', [{ id: 'a', tool: 'a' }, { id: 'b', tool: 'b' }, { id: 'c', tool: 'c', dependsOn: ['a', 'b'] }], tools);
    await tick(t, deps(tools));
    expect(order.slice(0, 2).sort()).toEqual(['s:a', 's:b']); expect(order.at(-1)).toBe('run:c');
  });
});

describe('agentes especialistas e auditor (Fase 8)', () => {
  it('cada etapa recebe o agente responsável e o plano respeita o teto de alterações por agente', () => {
    const tools = reg(mk('r', { agent: 'discovery' }), mk('w', { kind: 'branch.create', agent: 'cloud' }));
    const t = createTask('x', 'o', [{ id: 'a', tool: 'r' }, { id: 'b', tool: 'w' }], tools);
    expect(t.steps.map((s) => s.agent)).toEqual(['discovery', 'cloud']);
    expect(() => createTask('x', 'o', [1, 2, 3, 4, 5].map((i) => ({ id: 'w' + i, tool: 'w' })), tools)).toThrow(/agente cloud pode alterar no máximo 4/);
    expect(() => createTask('x', 'o', [{ id: 'a', tool: 'sem' }], tools)).toThrow(/desconhecida/);
  });
  it('ferramenta sem agente é recusada (falha fechada)', () => {
    const tools = reg(mk('r', { agent: undefined as unknown as string }));
    expect(() => createTask('x', 'o', [{ id: 'a', tool: 'r' }], tools)).toThrow(/Nenhum agente habilitado/);
  });
  it('tarefa concluída recebe veredito do auditor com evidências', async () => {
    const tools = reg(mk('r', { agent: 'discovery' }));
    const t = createTask('x', 'o', [{ id: 'a', tool: 'r' }], tools); await tick(t, deps(tools));
    expect(t.state).toBe('done'); expect(t.audit?.ok).toBe(true);
  });
  it('auditor reprova: sem evidência, R4 sem aprovação, dependência não concluída e agente sem aceite', async () => {
    const tools = reg(mk('r', { agent: 'discovery' }));
    const t = createTask('x', 'o', [{ id: 'a', tool: 'r' }, { id: 'b', tool: 'r', dependsOn: ['a'] }], tools); await tick(t, deps(tools));
    const forged = structuredClone(t); forged.steps[0]!.evidence = []; forged.steps[1]!.risk = 'R4'; forged.steps[1]!.approved = false; forged.steps[0]!.status = 'pending'; forged.origin = 'agent:x';
    const v = auditTask(forged); expect(v.ok).toBe(false);
    const msgs = v.findings.map((f) => f.msg).join('|');
    expect(msgs).toMatch(/sem aceite/); expect(msgs).toMatch(/R4 executada sem aprovação/); expect(msgs).toMatch(/dependência não concluída/);
    forged.steps[1]!.status = 'done'; forged.steps[0]!.status = 'done'; expect(auditTask(forged).findings.map((f) => f.msg).join('|')).toMatch(/sem evidência/);
  });
  it('R3 liberada por política vira aviso, não falha', () => {
    const tools = reg(mk('r', { agent: 'discovery' })); const t = createTask('x', 'o', [{ id: 'a', tool: 'r' }], tools);
    Object.assign(t.steps[0]!, { status: 'done', risk: 'R3', approved: false, reason: 'Coberta pela política p1.', evidence: [{ at: 1, tool: 'r', summary: 's', hash: 'h' }] });
    const v = auditTask(t); expect(v.ok).toBe(true); expect(v.findings[0]!.level).toBe('aviso');
  });
});

describe('referências entre etapas ({{s1.campo}})', () => {
  const REF = 'abcdefghij0123456789';
  const mkTools = (log: Record<string, unknown>[]) => reg(
    mk('criar', { run: async () => ({ ref: REF }) }),
    mk('usar', { validate: (p) => (/^[a-z0-9]{20}$/.test(String(p.ref)) ? null : 'ref inválido'), run: async (p) => { log.push({ ...p }); return { ok: 1 }; } }));
  it('valida o plano com valor de exemplo, exige dependsOn e resolve na execução', async () => {
    const log: Record<string, unknown>[] = []; const tools = mkTools(log);
    expect(validatePlan([{ id: 's1', tool: 'criar' }, { id: 's2', tool: 'usar', params: { ref: '{{s1.ref}}' }, dependsOn: ['s1'] }], tools)).toEqual([]);
    expect(validatePlan([{ id: 's1', tool: 'criar' }, { id: 's2', tool: 'usar', params: { ref: '{{s1.ref}}' } }], tools).join()).toMatch(/dependsOn/);
    const t = createTask('t', 'o', [{ id: 's1', tool: 'criar' }, { id: 's2', tool: 'usar', params: { ref: '{{s1.ref}}' }, dependsOn: ['s1'] }], tools);
    await tick(t, deps(tools));
    expect(t.state).toBe('done'); expect(log).toEqual([{ ref: REF }]); expect(t.steps[1]!.params.ref).toBe(REF);
  });
  it('resultado sem o campo ⇒ a etapa falha com explicação, sem executar', async () => {
    const log: Record<string, unknown>[] = []; const tools = reg(mk('criar', { run: async () => ({ outro: 1 }) }), mk('usar', { run: async (p) => { log.push(p); return {}; } }));
    const t = createTask('t', 'o', [{ id: 's1', tool: 'criar' }, { id: 's2', tool: 'usar', params: { ref: '{{s1.ref}}' }, dependsOn: ['s1'] }], tools);
    await tick(t, deps(tools));
    expect(t.steps[1]!.status).toBe('failed'); expect(t.steps[1]!.error).toMatch(/ler "ref"/); expect(log).toEqual([]);
  });
  it('a aprovação é presa ao valor já resolvido', async () => {
    const tools = reg(mk('criar', { run: async () => ({ ref: REF }) }), mk('mut', { kind: 'branch.create', validate: () => null }));
    const t = createTask('t', 'o', [{ id: 's1', tool: 'criar' }, { id: 's2', tool: 'mut', params: { ref: '{{s1.ref}}' }, dependsOn: ['s1'] }], tools);
    await tick(t, deps(tools)); expect(t.steps[1]!.status).toBe('awaiting_approval'); expect(t.steps[1]!.params.ref).toBe(REF);
  });
});

describe('aprovar o plano inteiro', () => {
  it('cobre as etapas que faltam por tempo limitado; vencido, volta a pedir; R4 nunca é coberta', async () => {
    const log: string[] = [];
    const tools = reg(mk('w1', { kind: 'branch.create', log }), mk('w2', { kind: 'branch.create', log }), mk('kill', { kind: 'killswitch.change', log }));
    const t = createTask('t', 'o', [{ id: 'a', tool: 'w1' }, { id: 'b', tool: 'w2', dependsOn: ['a'] }], tools);
    await tick(t, deps(tools)); expect(t.steps[0]!.status).toBe('awaiting_approval');
    expect(approvePlan(t, 'dono')).toBe(2); await tick(t, deps(tools));
    expect(t.state).toBe('done'); expect(log).toEqual(['run:w1', 'run:w2']); expect(t.pendingAudit.map((a) => a.action)).toContain('engine.approve.plan:w2');
    const old = createTask('t2', 'o', [{ id: 'a', tool: 'w1' }], tools); await tick(old, deps(tools));
    approvePlan(old, 'dono', Date.now() - 3 * 3600_000); await tick(old, deps(tools)); expect(old.steps[0]!.status).toBe('awaiting_approval'); // vencida
    const r4 = createTask('t3', 'o', [{ id: 'k', tool: 'kill' }], tools); await tick(r4, deps(tools));
    if (r4.steps[0]!.status === 'awaiting_approval') { approvePlan(r4, 'dono'); await tick(r4, deps(tools)); expect(r4.steps[0]!.status).not.toBe('done'); }
    else expect(r4.steps[0]!.status).toBe('failed'); // soberana: negada direto
  });
});
