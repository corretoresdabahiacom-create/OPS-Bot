# Matriz de conformidade — Universal Ops Bot (2026-12-01)

Base: prompt mestre (seções 1–18, fases 0–11), módulo LEA, especificação consolidada e Constituição.
Legenda: ✅ implementado e comprovado por teste/uso · ◐ parcial · ○ ausente · ⚠ implementado mas NÃO comprovado.
Evidência desta auditoria: leitura do código, `npm test` (205 passam, 15 pulados — são os de Postgres real, exigem `UOB_TEST_PG`), `tsc` estrito limpo, deploys do CI verdes.

## 1. Constituição (requisito obrigatório)
| Item | Status | Evidência / lacuna |
|---|---|---|
| Documento constitucional com hash e verificação antes de operar | ✅ | `docs/UNIVERSAL_OPS_CONSTITUTION.md` + `CONSTITUTION.sha256`, texto e SHA embutidos em `apps/api/src/constitution.ts`; divergência ⇒ LOCKDOWN (vigia e reativação) |
| Armazenar em local separado do ambiente dos agentes | ◐ | Está embutida no código do Worker; agentes não escrevem (caminhos protegidos), mas não há cofre separado |
| Histórico de versões da Constituição | ◐ | Git + hash; sem tabela de versões própria |
| Alterar só com autenticação forte do proprietário | ◐ | Alteração é via commit no repositório; não há procedimento separado/MFA específico para emendar |
| Proibições de autoalteração aplicadas em código | ✅ | `SOVEREIGN` em `packages/security`, `restrict` do vigia/auditor, bloqueio de escrita no próprio repo; suíte "SOBERANIA" com verificação por mutação |
| Estados ACTIVE/PAUSED/DISABLED/EMERGENCY_LOCKDOWN | ✅ | `apps/api/src/sovereign.ts`, Durable Object com CAS + ledger; substituto Supabase (migration 0005) |
| Reativação só pelo dono, MFA aal2 e checagem de integridade | ✅ | Testada; reativação nega sob trava externa |
| Kill switch independente do orquestrador/IA | ✅ | Auditor em Worker separado + `breakglass.bat` pelo PC do dono |
| Revogação de sessões ao desligar | ✅ | `revokedBefore` + logout global. Limite: refresh tokens só do dono que acionou |
| Claude API desativável sem derrubar o núcleo; chave só no cofre | ✅ | Cadeia de IA em 10 provedores, tetos por uso |
| Testes obrigatórios (itens 10.1–10.12) | ◐ | Maioria coberta; "agente tenta contornar deliberadamente" existe por mutação, não como suíte adversarial dedicada |

## 2. Fases do prompt mestre
| Fase | Status | Situação real |
|---|---|---|
| 0 Auditoria (6 documentos: AUDIT_REPORT, EXISTING_ENVIRONMENT, ARCHITECTURE_PROPOSAL, DEPENDENCY_MAP, SECURITY_GAP_ANALYSIS, IMPLEMENTATION_PLAN) | ○ | Não existem. Este arquivo é a primeira matriz formal |
| 1 Fundação | ◐ | Monorepo TS strict, CI, deploy. Estrutura difere da proposta: faltam `packages/shared`, `orchestration`, `execution`, `agents`, `testing`, `infrastructure` (o que existe: `engine`, `contracts`, `security`, `connectors`, `apps/auditor`) |
| 2 Segurança/identidade | ◐ | R1–R4, aprovação de uso único com fingerprint, RLS/MFA testados em Postgres real, auditoria encadeada, cofre AES-GCM. Organizações/membros existem no banco, mas a UI é de dono único; "Credential Broker" não é módulo separado |
| 3 GitHub | ◐ | Token (várias contas), branch, arquivo, PR, secrets, deploy. **Falta** GitHub App/OAuth, webhooks, leitura de Actions/workflows dedicada, variables |
| 4 Supabase | ◐ | Várias contas, migrations com hash/divergência, criação de projeto. **Falta** Auth/RLS/Storage/Edge Functions configuráveis por ferramenta, logs, OAuth |
| 5 Cloudflare | ◐ | Publicação do Worker próprio. **Falta** DNS, rotas, domínios, R2, Queues, Workflows, logs, rollback, separação dev/homolog/prod |
| 6 Execution Engine | ◐ | Tool Registry (13 ferramentas), DAG, idempotência, retry/backoff, dead-letter, cron de retomada. **Falta** Cloudflare Queues/Workflows (hoje KV+cron, sem garantia transacional forte) |
| 7 Runners isolados | ◐ | GitHub Actions efêmero com receitas fixas. **Falta** limites de CPU/memória/rede configuráveis, artefatos, Cloudflare Containers |
| 8 Orquestrador multiagente | ◐ | Há UM orquestrador (chat → plano validado → DAG). **Não há** os agentes especialistas (Discovery, Architect, Developer, Database, Cloud, Security, QA, Browser, Recovery, Auditor), seleção de modelo por custo, memória/resumos. O "Auditor" é o Worker de soberania, não verificador de evidências de tarefas |
| 9 Navegador | ◐ | Playwright declarativo, domínios autorizados, evidências, login assistido. Sem loop visual (modelo não "vê" a página) |
| 10 Dashboard/Chat | ◐ | Dashboard e chat com dados reais. **Faltam** painéis dedicados de Agentes, Infraestrutura, Custos, Logs e testes E2E de UI |
| 11 Auditoria final/produção | ◐ | Relatório final existe, mas o próprio dizia "LEA inexistente" (hoje desatualizado). Faltam auditoria fail-closed em R3/R4, backups, alertas, testes de carga |

## 3. LEA (PowerShell)
| Item | Status |
|---|---|
| Serviço, allowlist por tabela, pastas por dispositivo, jobs de entrega única, revalidação no servidor, conexão de saída, revogação | ✅ no servidor (testes) |
| `lea.ps1` rodando no Windows real | ⚠ Escrito sem PowerShell disponível; só `selftest` no seu PC comprova. Nunca confirmado nesta conversa |
| Central de aprovações com comando completo, diretório, risco | ◐ aba Executor Local; conferir se mostra todos os campos exigidos |
| PowerShell 7, Python, Claude Code CLI, npm/pnpm/yarn | ○ só PS 5.1 e allowlist reduzida |

## 4. Fluxo consolidado (etapas 1–8)
| Etapa | Status |
|---|---|
| 1–2 Planejar e **gerar o projeto** (estrutura, código, testes) a partir de linguagem natural | ○ O chat gera planos de ferramentas, não scaffolding de projeto novo |
| 3 Repositório GitHub, validação, envio do projeto inicial | ◐ branch/arquivos/PR sim; criar repo e `git init/push` via LEA não implementado como fluxo |
| 5 Supabase completo (tabelas, Auth, RLS, Storage, backups, testes de isolamento) | ◐ migrations e criação de projeto; sem fluxo que gere schema/RLS do projeto do usuário |
| 6 Versionamento contínuo | ◐ |
| 7 Cloudflare + integração GitHub/Supabase/CF e testes pós-deploy | ◐ só do próprio bot |
| 8 Manutenção (dependências, vulnerabilidades, monitoramento) | ◐ vigia (cron) só observa tarefas e Constituição |
| 15 Cenário de aceite ponta a ponta em projeto de teste | ○ nunca executado |

## 5. Outros requisitos
| Item | Status |
|---|---|
| Redação de segredos, anti-SSRF no push, prompt injection (anexos/páginas como dado) | ✅ |
| Limites de orçamento por projeto | ◐ só tetos de tokens de IA; sem custo por projeto |
| Economia (free tier, cache, modelo por tarefa) | ◐ KV com índices e kill-switch de cota; cadeia de IA gratuita |
| Conectores extensíveis (Firebase, AWS, Vercel, Stripe, n8n…) | ○ só GitHub, Supabase, Cloudflare, IA, mídia |
| Documentação exigida (README, ARCHITECTURE, SECURITY, DATA_MODEL, CONNECTORS, EXECUTION_ENGINE, API, DEPLOYMENT, CHANGELOG, IMPLEMENTATION_STATUS) | ◐ existem 6; **faltam** DATA_MODEL, EXECUTION_ENGINE, API, CHANGELOG (DEPLOY.md em vez de DEPLOYMENT.md) |
| Consistência da documentação | ⚠ A tabela de fases no topo de `IMPLEMENTATION_STATUS.md` está desatualizada (mostra fases 6–9 como "○" e "51 testes"); `RELATORIO_FINAL.md` ainda diz "LEA inexistente" e "99 testes". Os textos por fase abaixo estão corretos |

## 6. Riscos abertos
1. Chave DeepSeek exposta no chat: revogar.
2. `lea.ps1` sem prova de execução no Windows.
3. `wrangler.toml` sem `id` fixo do KV (provisionamento automático): risco teórico de novo namespace vazio.
4. 15 testes de Postgres não rodam no CI padrão.
5. Pendências do dono: migration 0005, Security Advisor no projeto real, crédito Anthropic, `sb_secret` exposto antigo, deploy Git duplicado no Cloudflare.
6. Geração de imagem pela Pollinations aguarda a chave do dono.

## 7. Veredito
Implementado e comprovado: o núcleo de segurança/soberania, o motor de tarefas, o chat→plano, runners, navegador, cadeia de IA, cofre, auditoria e deploy do próprio bot. **Não está implementado "tudo"**: faltam os agentes especialistas, geração de projetos novos, Cloudflare completo (DNS/Queues/Workflows/R2), GitHub App, conectores adicionais, painéis de custos/agentes/infra, documentos obrigatórios e o cenário de aceite ponta a ponta. A Constituição foi mantida integralmente.
