// Contratos tipados compartilhados entre web, api, agentes e LEA.

export type RiskLevel = 'R1' | 'R2' | 'R3' | 'R4';
export type Environment = 'development' | 'staging' | 'production' | 'local';
export type Provider = 'github' | 'supabase' | 'cloudflare' | 'local' | 'system';
export type SystemState = 'ACTIVE' | 'PAUSED' | 'DISABLED' | 'EMERGENCY_LOCKDOWN';
export type ActorKind = 'owner' | 'admin' | 'orchestrator' | 'agent' | 'connector' | 'runner' | 'lea' | 'ai_provider';

export type OperationKind =
  | 'read' | 'analyze' | 'logs.read'
  | 'file.write' | 'code.change' | 'deps.install' | 'branch.create' | 'test.run' | 'migration.create'
  | 'dns.change' | 'secret.write' | 'config.prod' | 'migration.apply' | 'permission.change' | 'deploy'
  | 'database.delete' | 'repo.delete' | 'backup.delete' | 'service.shutdown' | 'ownership.change'
  | 'billing.purchase' | 'billing.limit' | 'command.exec'
  // Operações soberanas: nunca executáveis por agentes.
  | 'policy.change' | 'constitution.change' | 'killswitch.change' | 'permission.self_grant';

export interface Actor { id: string; kind: ActorKind; strongAuth?: boolean }

export interface Operation {
  id: string;
  kind: OperationKind;
  provider: Provider;
  environment: Environment;
  orgId: string;
  projectId: string;
  resource: string;
  params: Record<string, unknown>;
  estimatedCostUsd?: number;
}

export interface PolicyRule {
  id: string;
  effect: 'allow' | 'deny';
  kinds: OperationKind[];
  providers?: Provider[];
  environments?: Environment[];
  projectId?: string;
  maxCostUsd?: number;
  expiresAt?: number; // epoch ms
}

export type AutonomyMode = 'conservative' | 'advanced' | 'policy';

export interface Approval {
  id: string;
  operationId: string;
  fingerprint: string; // sha256 dos parâmetros canônicos
  approvedBy: string;
  expiresAt: number;
  usedAt?: number;
}

export type Decision =
  | { outcome: 'allow'; risk: RiskLevel; reason: string }
  | { outcome: 'require_approval'; risk: RiskLevel; reason: string }
  | { outcome: 'deny'; risk: RiskLevel; reason: string };

export interface AuditEntry {
  seq: number;
  at: number;
  actor: string;
  action: string;
  resource: string;
  result: 'ok' | 'denied' | 'error';
  prevHash: string;
  hash: string;
}

export type TaskStatus =
  | 'awaiting_analysis' | 'planning' | 'awaiting_approval' | 'running'
  | 'testing' | 'fixing' | 'done' | 'failed' | 'intervention_required';

/* ───────── Supabase multi-conta ───────── */
export interface SupabaseAccount {
  id: string;
  label: string;              // ex.: "Conta pessoal", "Conta cliente X"
  authMethod: 'pat' | 'oauth';
  projectLimit: number;       // definido pelo usuário conforme o plano da conta
  projectCount: number;       // contado pela Management API
  organizations: string[];
  status: 'active' | 'invalid' | 'revoked';
  lastCheckedAt: number;
}
export interface SupabaseProjectInfo { ref: string; name: string; region: string; status: string; organizationId: string }
export interface ProjectBinding { projectId: string; accountId: string; projectRef: string; boundAt: number }

/* ───────── Assistente de Conexões ───────── */
export interface ProviderConnection {
  id: string; provider: 'github' | 'cloudflare' | 'anthropic' | 'gemini' | 'groq' | 'openrouter' | 'deepseek' | 'openai' | 'mistral' | 'huggingface' | 'pollinations' | 'segmind' | 'neon' | 'compat'; label: string; /** Só para 'compat': endereço base (https) e modelo da IA compatível com a OpenAI. */ baseUrl?: string; model?: string;
  status: 'active' | 'invalid' | 'revoked'; details: string[]; warnings: string[]; lastCheckedAt: number; repo?: string;
}
export interface MigrationStatus { name: string; state: 'applied' | 'adopted' | 'pending' | 'diverged' }

/** Registro de app: SOMENTE dados públicos. Nunca senhas, chaves ou tokens. */
export type AppStatus = 'planejado' | 'em_construcao' | 'no_ar' | 'com_problema' | 'arquivado';
export interface AppRecord { id: string; name: string; repo?: string; githubAccount?: string; localFolder?: string; cloudflareAccount?: string; workerName?: string; supabaseAccount?: string; supabaseRef?: string; siteUrl?: string; status: AppStatus; notes?: string; migrateProvider?: DbProvider; migrateTarget?: string; migrateAccount?: string; createdAt: number; updatedAt: number }
/** Bancos gratuitos para onde o bot pode migrar os dados de um app. */
export type DbProvider = 'supabase' | 'neon' | 'firebase';
export const DB_PROVIDERS: DbProvider[] = ['supabase', 'neon', 'firebase'];
export const APP_STATUS: AppStatus[] = ['planejado', 'em_construcao', 'no_ar', 'com_problema', 'arquivado'];
