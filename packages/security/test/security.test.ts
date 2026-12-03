import { describe, expect, it } from 'vitest';
import type { Operation, PolicyRule } from '@uob/contracts';
import { AuditLog, consumeApproval, createApproval, evaluate, redact, transitionState, validateCommand, verifyConstitution, sha256 } from '../src/index';

const owner = { id: 'u1', kind: 'owner' as const, strongAuth: true };
const agent = { id: 'a1', kind: 'agent' as const };
const op = (o: Partial<Operation> = {}): Operation => ({
  id: 'op1', kind: 'branch.create', provider: 'github', environment: 'development',
  orgId: 'orgA', projectId: 'p1', resource: 'repo/x', params: { name: 'feat' }, ...o,
});
const rules: PolicyRule[] = [
  { id: 'allow-dev', effect: 'allow', kinds: ['branch.create', 'test.run', 'code.change'], environments: ['development'] },
  { id: 'no-prod-dns', effect: 'deny', kinds: ['dns.change'], environments: ['production'] },
];
const ctx = { actor: agent, state: 'ACTIVE' as const, mode: 'advanced' as const, rules };

describe('motor de políticas', () => {
  it('R1 permitido', () => expect(evaluate(op({ kind: 'read' }), ctx).outcome).toBe('allow'));
  it('R2 coberto por política', () => expect(evaluate(op(), ctx).outcome).toBe('allow'));
  it('modo avançado: R2 reversível sem regra segue; comando no PC, R3 e deny continuam valendo', () => {
    const adv = { ...ctx, mode: 'advanced' as const, rules: [] };
    expect(evaluate(op({ kind: 'branch.create' }), adv).outcome).toBe('allow');
    expect(evaluate(op({ kind: 'command.exec' }), adv).outcome).toBe('require_approval');
    expect(evaluate(op({ kind: 'deploy' }), adv).outcome).toBe('require_approval');
    expect(evaluate(op({ kind: 'file.write', environment: 'production' }), adv).outcome).toBe('require_approval');
    expect(evaluate(op({ kind: 'branch.create' }), { ...adv, rules: [{ id: 'no', effect: 'deny', kinds: ['branch.create'] }] }).outcome).toBe('deny');
    expect(evaluate(op({ kind: 'branch.create' }), { ...adv, mode: 'policy' }).outcome).toBe('require_approval');
  });
  it('modo conservador exige aprovação', () => expect(evaluate(op(), { ...ctx, mode: 'conservative' }).outcome).toBe('require_approval'));
  it('R2 em produção vira R3', () => expect(evaluate(op({ environment: 'production' }), ctx)).toMatchObject({ outcome: 'require_approval', risk: 'R3' }));
  it('deny vence', () => expect(evaluate(op({ kind: 'dns.change', environment: 'production' }), ctx).outcome).toBe('deny'));
  it('R4 sempre exige aprovação', () => expect(evaluate(op({ kind: 'database.delete' }), { ...ctx, rules: [{ id: 'x', effect: 'allow', kinds: ['database.delete'] }] }).outcome).toBe('require_approval'));
  it('custo exige aprovação', () => expect(evaluate(op({ estimatedCostUsd: 5 }), ctx).outcome).toBe('require_approval'));
  it('política expirada não vale', () => expect(evaluate(op(), { ...ctx, mode: 'policy', rules: [{ ...rules[0]!, expiresAt: 1 }] }).outcome).toBe('require_approval'));
  it('agente não eleva permissões', () => {
    for (const k of ['permission.self_grant', 'policy.change', 'constitution.change', 'killswitch.change'] as const)
      expect(evaluate(op({ kind: k }), ctx).outcome).toBe('deny');
  });
  it('kill switch bloqueia agentes', () => {
    for (const s of ['PAUSED', 'DISABLED', 'EMERGENCY_LOCKDOWN'] as const)
      expect(evaluate(op({ kind: 'read' }), { ...ctx, state: s }).outcome).toBe('deny');
  });
});

describe('aprovações', () => {
  it('válida uma única vez', async () => {
    const a = await createApproval(op(), owner, 60_000);
    expect((await consumeApproval(a, op())).ok).toBe(true);
    expect((await consumeApproval(a, op())).ok).toBe(false);
  });
  it('expirada falha', async () => {
    const a = await createApproval(op(), owner, 1000, 0);
    expect((await consumeApproval(a, op(), 5000)).ok).toBe(false);
  });
  it('alterada falha', async () => {
    const a = await createApproval(op(), owner, 60_000);
    expect((await consumeApproval(a, op({ params: { name: 'main' } }))).ok).toBe(false);
  });
  it('outra operação falha', async () => {
    const a = await createApproval(op(), owner, 60_000);
    expect((await consumeApproval(a, op({ id: 'op2' }))).ok).toBe(false);
  });
  it('agente não aprova', async () => { await expect(createApproval(op(), agent, 1000)).rejects.toThrow(); });
});

describe('kill switch', () => {
  it('agente não altera estado', () => expect(transitionState('DISABLED', 'ACTIVE', agent).ok).toBe(false));
  it('reativação exige auth forte', () => expect(transitionState('DISABLED', 'ACTIVE', { id: 'u1', kind: 'owner' }).ok).toBe(false));
  it('proprietário reativa', () => expect(transitionState('DISABLED', 'ACTIVE', owner).ok).toBe(true));
});

describe('auditoria e integridade', () => {
  it('detecta adulteração', async () => {
    const log = new AuditLog();
    await log.append({ actor: 'u1', action: 'deploy', resource: 'x', result: 'ok' });
    await log.append({ actor: 'u1', action: 'test', resource: 'y', result: 'ok' });
    expect(await log.verify()).toBe(true);
    (log.entries as unknown[])[0] = { ...log.entries[0]!, resource: 'z' };
    expect(await log.verify()).toBe(false);
  });
  it('constituição alterada é detectada', async () => {
    const h = await sha256('original');
    expect((await verifyConstitution('original', h)).ok).toBe(true);
    expect((await verifyConstitution('alterada', h)).ok).toBe(false);
  });
  it('redige segredos', () => {
    const t = redact('token=abc123 ghp_' + 'a'.repeat(36));
    expect(t).not.toMatch(/abc123|ghp_a/);
  });
});

describe('LEA', () => {
  const base = { cwd: 'C:\\Projetos\\barberflow', allowedRoots: ['C:\\Projetos'] };
  it('permite git status', () => expect(validateCommand({ ...base, executable: 'git', args: ['status'] }).ok).toBe(true));
  it('bloqueia encadeamento', () => expect(validateCommand({ ...base, executable: 'git', args: ['status;', 'rm', '-r', 'x'] }).ok).toBe(false));
  it('bloqueia executável fora da lista', () => expect(validateCommand({ ...base, executable: 'cmd.exe', args: [] }).ok).toBe(false));
  it('bloqueia iex/download', () => expect(validateCommand({ ...base, executable: 'npm', args: ['run', 'x', 'iex'] }).ok).toBe(false));
  it('bloqueia diretório fora do escopo', () => expect(validateCommand({ ...base, cwd: 'C:\\Windows', executable: 'git', args: ['status'] }).ok).toBe(false));
  it('bloqueia force push', () => expect(validateCommand({ ...base, executable: 'git', args: ['push', '--force'] }).ok).toBe(false));
  it('bloqueia pwsh -Command', () => expect(validateCommand({ ...base, executable: 'pwsh', args: ['-Command', 'x'] }).ok).toBe(false));
});
