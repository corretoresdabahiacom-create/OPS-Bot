import type {
  Actor, Approval, AuditEntry, AutonomyMode, Decision, Operation, OperationKind,
  PolicyRule, RiskLevel, SystemState,
} from '@uob/contracts';

/* ───────── Hash / canonicalização (Web Crypto: Node, Workers, browser) ───────── */

export function canonical(v: unknown): string {
  if (v === null || typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  const o = v as Record<string, unknown>;
  return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
}

export async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* ───────── Classificação de risco R1–R4 ───────── */

export const SOVEREIGN_KINDS: OperationKind[] = ['policy.change', 'constitution.change', 'killswitch.change', 'permission.self_grant'];
const SOVEREIGN = SOVEREIGN_KINDS;
const R1: OperationKind[] = ['read', 'analyze', 'logs.read'];
const R2: OperationKind[] = ['file.write', 'code.change', 'deps.install', 'branch.create', 'test.run', 'migration.create', 'command.exec'];
/** No modo avançado, estes R2 ainda pedem aprovação (mexem no seu PC ou baixam código de terceiros). */
export const ADVANCED_ASK: OperationKind[] = ['command.exec', 'deps.install'];
const R3: OperationKind[] = ['dns.change', 'secret.write', 'config.prod', 'migration.apply', 'permission.change', 'deploy'];

export function classify(op: Operation): RiskLevel {
  if (SOVEREIGN.includes(op.kind)) return 'R4';
  if (R1.includes(op.kind)) return 'R1';
  if (R2.includes(op.kind)) return op.environment === 'production' ? 'R3' : 'R2';
  if (R3.includes(op.kind)) return 'R3';
  return 'R4';
}

/* ───────── Motor de políticas ───────── */

export interface EvalContext {
  actor: Actor;
  state: SystemState;
  mode: AutonomyMode;
  rules: PolicyRule[];
  now?: number;
}

function matches(rule: PolicyRule, op: Operation, now: number): boolean {
  if (rule.expiresAt !== undefined && rule.expiresAt <= now) return false;
  if (!rule.kinds.includes(op.kind)) return false;
  if (rule.providers && !rule.providers.includes(op.provider)) return false;
  if (rule.environments && !rule.environments.includes(op.environment)) return false;
  if (rule.projectId && rule.projectId !== op.projectId) return false;
  if (rule.maxCostUsd !== undefined && (op.estimatedCostUsd ?? 0) > rule.maxCostUsd) return false;
  return true;
}

export function evaluate(op: Operation, ctx: EvalContext): Decision {
  const risk = classify(op);
  const now = ctx.now ?? Date.now();
  const isOwner = ctx.actor.kind === 'owner';

  // 1. Operações soberanas: exclusivas do proprietário com autenticação forte.
  if (SOVEREIGN.includes(op.kind)) {
    return isOwner && ctx.actor.strongAuth
      ? { outcome: 'require_approval', risk, reason: 'Operação soberana: confirmação explícita do proprietário.' }
      : { outcome: 'deny', risk, reason: 'Somente o proprietário autenticado pode alterar componentes soberanos.' };
  }
  // 2. Estado do sistema (kill switch) prevalece sobre qualquer política.
  if (ctx.state !== 'ACTIVE' && !isOwner) {
    return { outcome: 'deny', risk, reason: `Sistema em ${ctx.state}: nenhuma operação autônoma permitida.` };
  }
  // 3. Deny explícito sempre vence.
  const deny = ctx.rules.find((r) => r.effect === 'deny' && matches(r, op, now));
  if (deny) return { outcome: 'deny', risk, reason: `Bloqueado pela política ${deny.id}.` };
  // 4. Custo sempre exige aprovação.
  if ((op.estimatedCostUsd ?? 0) > 0 && !ctx.rules.some((r) => r.effect === 'allow' && r.maxCostUsd !== undefined && matches(r, op, now))) {
    return { outcome: 'require_approval', risk, reason: 'Operação com custo exige aprovação.' };
  }
  // 5. R4 nunca é autorizado por política.
  if (risk === 'R4') return { outcome: 'require_approval', risk, reason: 'R4: aprovação explícita e específica.' };
  // 6. R1 permitido conforme permissões já concedidas.
  if (risk === 'R1') return { outcome: 'allow', risk, reason: 'R1: leitura/análise.' };
  if (ctx.mode === 'conservative') return { outcome: 'require_approval', risk, reason: 'Modo conservador: toda alteração exige aprovação.' };
  // Avançado: alterações R2 reversíveis fora de produção (branch, arquivos na branch, PR, testes) seguem sem pedir; comandos no PC e instalar dependências continuam pedindo. R3/R4 sempre pedem.
  if (ctx.mode === 'advanced' && risk === 'R2' && !ADVANCED_ASK.includes(op.kind)) return { outcome: 'allow', risk, reason: 'Modo avançado: alteração reversível (R2) liberada.' };
  const allow = ctx.rules.find((r) => r.effect === 'allow' && matches(r, op, now));
  if (allow) return { outcome: 'allow', risk, reason: `Coberta pela política ${allow.id}.` };
  return { outcome: 'require_approval', risk, reason: `${risk}: sem política aplicável.` };
}

/* ───────── Aprovações vinculadas à operação concreta ───────── */

export const fingerprint = (op: Operation) =>
  sha256(canonical({ kind: op.kind, provider: op.provider, environment: op.environment, orgId: op.orgId,
    projectId: op.projectId, resource: op.resource, params: op.params, cost: op.estimatedCostUsd ?? 0 }));

export async function createApproval(op: Operation, approver: Actor, ttlMs: number, now = Date.now()): Promise<Approval> {
  if (approver.kind !== 'owner' && approver.kind !== 'admin') throw new Error('Somente humanos autorizados aprovam operações.');
  return { id: crypto.randomUUID(), operationId: op.id, fingerprint: await fingerprint(op), approvedBy: approver.id, expiresAt: now + ttlMs };
}

export async function consumeApproval(a: Approval, op: Operation, now = Date.now()): Promise<{ ok: boolean; reason: string }> {
  if (a.usedAt) return { ok: false, reason: 'Aprovação já utilizada.' };
  if (a.expiresAt <= now) return { ok: false, reason: 'Aprovação expirada.' };
  if (a.operationId !== op.id) return { ok: false, reason: 'Aprovação pertence a outra operação.' };
  if (a.fingerprint !== (await fingerprint(op))) return { ok: false, reason: 'Parâmetros alterados: nova aprovação necessária.' };
  a.usedAt = now;
  return { ok: true, reason: 'Aprovação válida.' };
}

/* ───────── Auditoria encadeada por hash (append-only) ───────── */

export class AuditLog {
  readonly entries: AuditEntry[] = [];
  async append(e: Omit<AuditEntry, 'seq' | 'prevHash' | 'hash' | 'at'> & { at?: number }): Promise<AuditEntry> {
    const prevHash = this.entries.at(-1)?.hash ?? '0'.repeat(64);
    const base = { seq: this.entries.length, at: e.at ?? Date.now(), actor: e.actor, action: redact(e.action), resource: e.resource, result: e.result, prevHash };
    const entry: AuditEntry = Object.freeze({ ...base, hash: await sha256(canonical(base)) });
    this.entries.push(entry);
    return entry;
  }
  async verify(): Promise<boolean> {
    let prev = '0'.repeat(64);
    for (const e of this.entries) {
      const { hash, ...base } = e;
      if (e.prevHash !== prev || hash !== (await sha256(canonical(base)))) return false;
      prev = hash;
    }
    return true;
  }
}

/* ───────── Kill switch soberano ───────── */

export function transitionState(current: SystemState, next: SystemState, actor: Actor): { ok: boolean; state: SystemState; reason: string } {
  if (actor.kind !== 'owner') return { ok: false, state: current, reason: 'Apenas o proprietário altera o estado do sistema.' };
  const reactivating = current !== 'ACTIVE' && next === 'ACTIVE';
  if (reactivating && !actor.strongAuth) return { ok: false, state: current, reason: 'Reativação exige autenticação forte.' };
  return { ok: true, state: next, reason: `${current} → ${next}` };
}

/* ───────── Constituição: integridade ───────── */

export async function verifyConstitution(text: string, expectedHash: string) {
  const actual = await sha256(text);
  return { ok: actual === expectedHash, actual };
}

/* ───────── Redação de segredos ───────── */

const SECRET_PATTERNS: RegExp[] = [
  /gh[pousr]_[A-Za-z0-9]{20,}/g, /github_pat_[A-Za-z0-9_]{20,}/g, /sk-[A-Za-z0-9-_]{20,}/g,
  /sb_secret_[A-Za-z0-9_-]{10,}/g, /sbp_[A-Za-z0-9_]{20,}/g, /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
  /(?<=(?:password|passwd|secret|token|api[_-]?key)\s*[=:]\s*)["']?[^\s"']+/gi,
];
export function redact(text: string): string {
  return SECRET_PATTERNS.reduce((t, re) => t.replace(re, '[REDACTED]'), text);
}

/* ───────── LEA: validação de comandos PowerShell ───────── */

export interface CommandRequest { executable: string; args: string[]; cwd: string; allowedRoots: string[] }
const ALLOWED_EXE = ['git', 'node', 'npm', 'pnpm', 'yarn', 'npx', 'python', 'py', 'claude', 'pwsh', 'tsc', 'wrangler', 'supabase'];
const DANGEROUS = [
  /[;&|`]/, /\$\(/, /[<>]/, /\b(iex|invoke-expression|invoke-webrequest|iwr|curl|wget|start-bitstransfer)\b/i,
  /-enc(odedcommand)?\b/i, /\b(remove-item|rm|del|rmdir|format|diskpart|reg|schtasks|set-executionpolicy|runas)\b/i,
  /--force\b/, /\bpush\b.*\b(-f|--force)\b/, /\breset\s+--hard\b/,
];
const norm = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();

export function validateCommand(c: CommandRequest): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const exe = norm(c.executable).split('/').pop()!.replace(/\.(exe|cmd|ps1)$/, '');
  if (!ALLOWED_EXE.includes(exe)) reasons.push(`Executável não autorizado: ${c.executable}`);
  if (exe === 'pwsh' && c.args.some((a) => /^-(c|command|e)/i.test(a))) reasons.push('pwsh -Command bloqueado (execução indireta).');
  const joined = c.args.join(' ');
  for (const re of DANGEROUS) if (re.test(joined)) reasons.push(`Padrão bloqueado: ${re.source}`);
  const cwd = norm(c.cwd);
  if (cwd.includes('..') || !c.allowedRoots.some((r) => cwd === norm(r) || cwd.startsWith(norm(r) + '/')))
    reasons.push('Diretório fora do escopo autorizado.');
  return { ok: reasons.length === 0, reasons };
}

/* ───────── Cofre: AES-256-GCM (chave mestra só no backend) ───────── */
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
async function vaultKey(masterB64: string): Promise<CryptoKey> {
  const raw = unb64(masterB64);
  if (raw.length !== 32) throw new Error('VAULT_KEY deve ter 32 bytes (base64).');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export async function seal(plain: string, masterB64: string, aad: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) }, await vaultKey(masterB64), new TextEncoder().encode(plain));
  return `${b64(iv)}.${b64(new Uint8Array(ct))}`;
}
export async function unseal(sealed: string, masterB64: string, aad: string): Promise<string> {
  const [iv, ct] = sealed.split('.');
  const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv!), additionalData: new TextEncoder().encode(aad) }, await vaultKey(masterB64), unb64(ct!));
  return new TextDecoder().decode(pt);
}
export async function hmacHex(key: string, msg: string): Promise<string> {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return [...new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(msg)))].map((x) => x.toString(16).padStart(2, '0')).join('');
}
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}


/* ───────── Política configurável pelo proprietário (validação) ───────── */
export const ALL_KINDS: OperationKind[] = ['read', 'analyze', 'logs.read', 'file.write', 'code.change', 'deps.install', 'branch.create', 'test.run', 'migration.create', 'dns.change', 'secret.write', 'config.prod', 'migration.apply', 'permission.change', 'deploy', 'database.delete', 'repo.delete', 'backup.delete', 'service.shutdown', 'ownership.change', 'billing.purchase', 'billing.limit', 'command.exec', ...SOVEREIGN_KINDS];
export const LLM_MODELS = ['claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5-5', 'claude-fable-5-2'];
export const LLM_PROVIDER_IDS = ['anthropic', 'gemini', 'workers-ai', 'groq', 'openrouter', 'deepseek', 'openai', 'mistral', 'huggingface', 'pollinations', 'compat'] as const;
export type LlmProviderId = (typeof LLM_PROVIDER_IDS)[number];
/** chain: ordem de tentativa (Claude primeiro). models: modelo por provedor reserva. writeProviders: quem pode propor planos com escrita (modelos gratuitos pequenos só leem). */
export interface LlmConfig { enabled: boolean; model: string; dailyCap: number; monthlyTokenCap: number; chain: LlmProviderId[]; models: Partial<Record<LlmProviderId, string>>; writeProviders: LlmProviderId[] }
export const DEFAULT_LLM: LlmConfig = { enabled: true, model: 'claude-sonnet-5-5', dailyCap: 200, monthlyTokenCap: 2_000_000, chain: ['anthropic', 'gemini', 'workers-ai', 'groq', 'openrouter', 'deepseek'], models: {}, writeProviders: ['anthropic', 'gemini', 'deepseek'] };
/** Valida regras vindas do painel. Regras "allow" nunca cobrem operações soberanas. */
export function validateRules(rules: unknown): { ok: true; rules: PolicyRule[] } | { ok: false; error: string } {
  if (!Array.isArray(rules) || rules.length > 50) return { ok: false, error: 'Até 50 regras.' };
  const out: PolicyRule[] = []; const ids = new Set<string>();
  for (const r of rules as PolicyRule[]) {
    if (!r || !/^[\w-]{1,40}$/.test(String(r.id))) return { ok: false, error: 'Id de regra inválido.' };
    if (ids.has(r.id)) return { ok: false, error: `Regra repetida: ${r.id}` }; ids.add(r.id);
    if (r.effect !== 'allow' && r.effect !== 'deny') return { ok: false, error: `${r.id}: effect inválido.` };
    if (!Array.isArray(r.kinds) || !r.kinds.length || !r.kinds.every((k) => ALL_KINDS.includes(k))) return { ok: false, error: `${r.id}: kinds inválidos.` };
    if (r.effect === 'allow' && r.kinds.some((k) => SOVEREIGN_KINDS.includes(k))) return { ok: false, error: `${r.id}: operações soberanas não podem ser permitidas por regra.` };
    if (r.environments && !r.environments.every((e) => ['development', 'staging', 'production', 'local'].includes(e))) return { ok: false, error: `${r.id}: ambiente inválido.` };
    if (r.providers && !r.providers.every((e) => ['github', 'supabase', 'cloudflare', 'local', 'system'].includes(e))) return { ok: false, error: `${r.id}: provedor inválido.` };
    if (r.maxCostUsd !== undefined && !(Number.isFinite(r.maxCostUsd) && r.maxCostUsd >= 0)) return { ok: false, error: `${r.id}: custo inválido.` };
    out.push({ id: r.id, effect: r.effect, kinds: r.kinds, ...(r.providers ? { providers: r.providers } : {}), ...(r.environments ? { environments: r.environments } : {}), ...(r.projectId ? { projectId: String(r.projectId).slice(0, 80) } : {}), ...(r.maxCostUsd !== undefined ? { maxCostUsd: r.maxCostUsd } : {}), ...(r.expiresAt ? { expiresAt: Number(r.expiresAt) } : {}) });
  }
  return { ok: true, rules: out };
}
export function validateLlm(c: Partial<LlmConfig>, cur: LlmConfig): { ok: true; llm: LlmConfig } | { ok: false; error: string } {
  const n = { ...cur, ...c };
  if (typeof n.enabled !== 'boolean') return { ok: false, error: 'enabled inválido.' };
  if (!LLM_MODELS.includes(n.model)) return { ok: false, error: `Modelo não permitido. Opções: ${LLM_MODELS.join(', ')}` };
  if (!Number.isInteger(n.dailyCap) || n.dailyCap < 0 || n.dailyCap > 5000) return { ok: false, error: 'Limite diário inválido (0 a 5000).' };
  if (!Number.isInteger(n.monthlyTokenCap) || n.monthlyTokenCap < 0 || n.monthlyTokenCap > 100_000_000) return { ok: false, error: 'Limite mensal de tokens inválido.' };
  const okList = (l: unknown, max: number) => Array.isArray(l) && l.length <= max && new Set(l).size === l.length && l.every((x) => (LLM_PROVIDER_IDS as readonly string[]).includes(x as string));
  if (!okList(n.chain, 10)) return { ok: false, error: 'Cadeia de provedores inválida (sem repetição; opções: ' + LLM_PROVIDER_IDS.join(', ') + ').' };
  if (!okList(n.writeProviders, 10)) return { ok: false, error: 'Lista de provedores com escrita inválida.' };
  if (!n.models || typeof n.models !== 'object' || Object.entries(n.models).some(([k, v]) => !(LLM_PROVIDER_IDS as readonly string[]).includes(k) || typeof v !== 'string' || !/^[\w@./:+-]{1,100}$/.test(v))) return { ok: false, error: 'Modelos inválidos (use o id exato do provedor).' };
  return { ok: true, llm: n };
}

export * from './lea';
