# Conectores

## Supabase — múltiplas contas
- Cada conta = um Personal Access Token (`sbp_…`) cadastrado pelo **painel → Contas Supabase** (nunca pelo chat).
- Fluxo: token validado na Management API (`/v1/organizations`, `/v1/projects`) → cifrado AES-256-GCM (AAD = id da conta) → guardado no KV `VAULT`. Só metadados voltam ao navegador.
- Capacidade: `projectCount` conta projetos ativos (pausados/inativos não contam); `projectLimit` é informado por você conforme o plano da conta.
- Vínculo **projeto do bot → conta + project ref**: o backend confere que o ref pertence à conta. Trocar de conta = refazer o vínculo.
- `GET /api/supabase/suggest` indica a conta com vaga para um projeto novo.
- Revogar apaga o token do cofre; a conta fica marcada `revoked` para histórico. Revogue também no Supabase.
- Próximo: OAuth oficial (sem PAT manual) e migração do cofre KV para Supabase Vault (migration 0002).

| Endpoint (proprietário) | Função |
|---|---|
| GET/POST `/api/supabase/accounts` | listar / adicionar conta |
| POST `/api/supabase/accounts/:id` | renomear / alterar limite |
| POST `/api/supabase/accounts/:id/refresh` | recontar projetos |
| GET `/api/supabase/accounts/:id/projects` | listar projetos da conta |
| DELETE `/api/supabase/accounts/:id` | revogar credencial |
| GET/POST `/api/bindings` | listar / vincular projeto → conta |
