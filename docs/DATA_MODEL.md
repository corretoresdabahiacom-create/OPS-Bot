# Modelo de dados

O estado vive em três lugares. Segredos nunca ficam em texto puro em nenhum deles.

## 1. Cloudflare KV `VAULT` (chaves com prefixo)
Valores sensíveis são cifrados com AES-256-GCM (chave `VAULT_KEY`, secret do Worker).

| Prefixo | Conteúdo |
|---|---|
| `meta:conn:` | Conexões (GitHub, Cloudflare, provedores de IA e de mídia). Token cifrado; só metadados em claro. |
| `meta:supabase:` | Contas Supabase (rótulo, limite de projetos, token cifrado). |
| `meta:agenttok:` | Tokens de agente (apenas hash SHA-256 do segredo, rótulo, validade, revogação). |
| `binding:` | Vínculo projeto ↔ projeto Supabase. |
| `task:` | Tarefas do motor (plano em DAG, etapas, evidências, veredito do Auditor). |
| `lea:` | Dispositivos pareados, fila e resultados de jobs do LEA. |
| `config:` | Limites e contadores diários (propostas de agente, mensagens, mídia), chave de desligamento de `list()`. |
| `idx:` | Índices por prefixo, para não usar `list()` (cota do plano gratuito). Reconciliados 1x/dia. |
| `vault:` | Valores cifrados auxiliares (sessões de navegador, evidências). |

## 2. Durable Object `STATE`
Estado soberano atômico: `ACTIVE`, `PAUSED`, `LOCKDOWN`, `DISABLED`, o marcador `revokedBefore` (invalida sessões e tokens emitidos antes) e o contador de geração. Existe uma cópia reserva no Supabase (`sov`), com troca manual.

## 3. Supabase (Postgres, com RLS)
Migrations em `migrations/` (aplicadas em ordem; `apply_all.sql` junta tudo, `verify.sql` confere).

| Migration | Tabelas e funções |
|---|---|
| 0001 | `organizations`, `memberships`, `projects`, `connections`, `policies`, `approvals`, `audit_log` (imutável por trigger), `system_state`, `constitution_versions`; funções `has_role`, `project_org`. |
| 0002 | `supabase_accounts` (limite padrão de 2 projetos), `project_supabase_bindings`. |
| 0003 | `create_organization` (bootstrap da primeira organização). |
| 0004 | `audit_append` (cadeia de hash), `audit_verify`. |
| 0005 | Esquema `sov`: `sov.kv`, `sov.meta`; funções `sov_rpc`, `sov_provision` (cópia reserva do estado soberano). |

Regras: todas as tabelas de `public` têm RLS ligado; a auditoria só aceita inserção e cada registro carrega o hash do anterior.

## Objeto Tarefa (em `task:`)
`Task` → `steps[]` (`id`, `tool`, `params`, `dependsOn`, `status`, `attempts`, `agent`, `risk`, `approval`, `evidence[]`) e `audit` (veredito). Ver `EXECUTION_ENGINE.md`.
