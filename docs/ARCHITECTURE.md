# Arquitetura
Web (React) → API (Cloudflare Worker) → [Execution Engine: Workflows/Queues/Durable Objects] → Conectores (GitHub/Supabase/Cloudflare) | Runners isolados | LEA (conexão de saída do Windows).
Supabase: Postgres + Auth + Vault (segredos). Toda operação passa por `evaluate()` → aprovação vinculada → execução → verificação → `AuditLog`.
O kill switch e as políticas ficam em tabelas que apenas o proprietário com MFA (aal2) altera via RLS; agentes usam credenciais sem esse privilégio.
Conectores implementam uma interface comum e são registrados no Tool Registry sem alterar o núcleo.
