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

## Assistente de Conexões (aba "Assistente")

O dono só **cria conta e autoriza permissão**; o bot faz o resto:

| Etapa | O que você faz | O que o bot faz |
|---|---|---|
| Supabase | Gera um Personal Access Token | Valida, cifra (AES-256-GCM), conta projetos, **aplica as migrations** (`uob_migrations`: hash, adoção das já aplicadas, recusa em divergência, transação única + verificação) |
| GitHub | Gera token fine-grained só para o repositório | Valida, avisa se for token classic ou sem push, guarda cifrado |
| Cloudflare | Gera token "Edit Cloudflare Workers" | Valida e guarda cifrado |

A API não usa mais chave manual: exige **sessão Supabase válida + MFA (aal2) + papel owner** (verificado sob RLS).
Endpoints: `GET/POST /api/supabase/accounts/:id/migrations`, `GET/POST /api/connections/{github|cloudflare}`, `DELETE /api/connections/:id`.
Teste de integração com Postgres real: `UOB_TEST_PG="-h /tmp -p 5544 -U pgu" npm test`.

## Hospedagem na Cloudflare (sem rodar nada local)
Um único Worker serve painel + API. A cada push em `main`, `.github/workflows/deploy.yml` testa, builda e publica.
`scripts/cf-prepare.mjs` cria o KV `uob-vault` e o secret `VAULT_KEY` (uma única vez). Sem `CLOUDFLARE_API_TOKEN` o deploy é pulado.
Segredos do GitHub necessários: `CLOUDFLARE_API_TOKEN` (modelo "Edit Cloudflare Workers" + permissão KV Edit) e, se o token enxergar mais de uma conta, `CLOUDFLARE_ACCOUNT_ID`.
Depois do 1º deploy: no Supabase → Authentication → URL Configuration, coloque a URL `*.workers.dev` em Site URL / Redirect URLs.

### Publicar automático (aba Assistente, passo 5)
O bot grava `CLOUDFLARE_API_TOKEN`/`CLOUDFLARE_ACCOUNT_ID` nos Secrets do GitHub (caixa selada, sem libsodium), dispara o workflow `deploy`, acompanha o resultado, descobre o endereço `*.workers.dev` e ajusta Site URL/Redirect URLs no Supabase.
Token do GitHub precisa de: Contents, Workflows, Secrets, Actions (Read and write) e Metadata (Read). O token da Cloudflare deve enxergar uma só conta.
Endpoints: `POST /api/publish/start`, `GET /api/publish/status`, `POST /api/publish/finish` (devolve `url` e `dashboardUrl`).

### Várias contas
Supabase, GitHub e Cloudflare aceitam quantas contas você quiser. No Assistente cada conta aparece como cartão selecionável; o bot lista os repositórios (GitHub) e as contas (Cloudflare) acessíveis pelo token escolhido, e o passo "Publicar" usa exatamente a combinação selecionada. `GET /api/connections/:id/targets` devolve repositórios/contas.
