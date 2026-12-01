# Status de implementação (evidência: `npm test` 205 passam + 15 de Postgres real pulados sem `UOB_TEST_PG`, `tsc` estrito, CI + deploy verdes)
Matriz detalhada contra o prompt mestre e a Constituição: `docs/CONFORMANCE_MATRIX.md`.

| Fase | Status | Situação |
|---|---|---|
| 0 Auditoria | ◐ | Matriz de conformidade criada; os 6 documentos de auditoria do prompt ainda não existem. |
| 1 Fundação | ◐ | Monorepo, TS strict, CI, deploy automático. Estrutura de pastas difere da proposta. |
| 2 Segurança | ✅ | R1–R4, aprovações de uso único, soberania, RLS/MFA testados em Postgres real, auditoria encadeada. |
| 3 GitHub | ◐ | Token, branch, arquivo, PR, secrets, deploy. Falta GitHub App/OAuth e webhooks. |
| 4 Supabase | ◐ | Contas, migrations com hash, criação de projeto. Falta Auth/RLS/Storage/Edge do projeto do usuário. |
| 5 Cloudflare | ◐ | Publicação do próprio Worker. Falta DNS, rotas, R2, Queues, Workflows. |
| 6 Execution Engine | ◐ | Ver abaixo; sem Queues/Workflows. |
| 7 Runners + LEA | ◐ | Runner GitHub Actions; LEA no servidor testado, `lea.ps1` sem prova no Windows. |
| 8 Orquestrador | ◐ | Um orquestrador (chat→plano); sem agentes especialistas. |
| 9 Browser | ◐ | Playwright declarativo + login assistido. |
| 10 UI | ◐ | Painel e chat com dados reais; faltam painéis de Agentes/Infra/Custos/Logs. |
| 11 Produção | ◐ | CI/CD ok; faltam auditoria fail-closed R3/R4, backups, alertas. |

## Fase 6 — Execution Engine (parcial, em produção)
Pacote `@uob/engine` + `apps/api/src/tools.ts`.
- **Tool Registry** tipado: `github.repo.read`, `github.branch.create`, `github.file.put`, `github.pr.open`, `github.deploy`, `supabase.migrations.status|apply`, `cloudflare.url`. Cada ferramenta valida parâmetros, declara risco (via policy engine) e tem `check` (consulta o estado remoto) e `verify`.
- **Tarefas = DAG** (máx. 20 etapas, ciclos/ids/ferramentas inválidas recusados), paralelismo só entre independentes (limite 3).
- **Política antes de tudo**: kill switch do servidor (`/api/system/state`), deny, risco R1–R4; modo conservador por padrão (toda alteração pede aprovação). Aprovação de uso único, presa aos parâmetros.
- **Recuperação**: timeout nunca é tratado como sucesso nem falha; antes de qualquer repetição consulta o estado remoto; retry com backoff só para erros temporários; operações longas (deploy) ficam pendentes e são retomadas pelo cron (5 min); ferramenta sem `check` interrompida → "precisa de você".
- **Idempotência**: chave por tarefa (`idempotencyKey`) e por etapa; branch/arquivo/PR existentes são confirmados, não duplicados.
- **Evidências** (hash + resumo redigido) e auditoria no log encadeado do banco (pendente quando rodado pelo cron, gravada no próximo acesso do dono).
- Proteções: `github.file.put` não escreve em `main`, nem em `.github/`, `scripts/`, `.env*`, `package.json`, `wrangler.toml`; não há ferramenta de merge.
- **Falta**: Cloudflare Queues/Workflows (hoje KV + cron; serve até dezenas de tarefas, sem garantias transacionais fortes — lease por tempo), DLQ com painel dedicado, mais ferramentas (merge com aprovação, DNS, secrets, criação de projeto Supabase).

## Fase 8 — Orquestrador (1ª versão: chat)
`POST /api/chat`: Claude (`claude-sonnet-5-5`, chave no cofre) → JSON `{reply, plan}` → validação tipada (1 reparo automático) → tarefa no motor. O modelo não aprova nada nem altera políticas; só enxerga o contexto (contas/projetos) e a lista de ferramentas. Limite de 200 mensagens/dia.
- **Falta**: agentes especializados separados, auditor independente, memória/resumos, seleção de modelo por custo.

## Fase 7 — Runners isolados (parcial)
- `RunnerProvider` (conectores) independente de provedor; implementação inicial **GitHub Actions** (`.github/workflows/runner.yml`).
- Ferramenta `runner.run` (R2, com aprovação): receitas **fixas** `install|test|build|typecheck|script <nome>`; o bot nunca envia comando livre. Entradas chegam ao shell só por variáveis de ambiente (sem injeção). Devolve conclusão, link e fim do log sem segredos.
- Isolamento: VM nova por execução (destruída ao fim), sem segredos do repositório, `contents: read`, sem credenciais persistidas, timeout 15 min, uma tarefa por run (id no título), nenhum acesso ao ambiente do bot.
- `github.runner.install` (R3): grava o runner em uma branch de outro repositório (depois, PR + merge pelo dono).
- **Falta/limites**: allowlist de rede e limites de CPU/memória não são configuráveis em runners hospedados (fixos do GitHub); artefatos ainda não são devolvidos (só log); execução de migrations autorizadas por runner; runner Cloudflare Containers; **LEA (serviço no Windows) segue pendente**.

## Fase 9 — Navegador autônomo (parcial)
- `BrowserProvider` + implementação Playwright em VM efêmera do GitHub Actions (`.github/workflows/browser.yml`): contexto novo a cada tarefa (sem cookies), sem segredos, só HTTPS, requisições fora dos domínios autorizados são abortadas, timeout 10 min.
- Ferramentas: `browser.read` (R1: goto/espera/extração/screenshot, sem cliques) e `browser.act` (R2, com aprovação: click/fill/press). Ações **declarativas** (nada de JS livre). Cliques que aceitam termos/enviam/pagam/apagam exigem `confirm:true`; campos de senha/token/código/cartão e valores com cara de segredo são recusados; CAPTCHA detectado → "precisa de você"; página fora do escopo → bloqueado; elemento não encontrado → "interface mudou, reavalie" (sem retry).
- Evidências: até 3 capturas JPEG, guardadas no cofre e exibidas na tarefa (`/api/evidence/:id`, só dono).
- **Limites**: sem login (o bot não recebe senhas nem contorna MFA), então painéis autenticados não são automatizados; o plano é do chat, sem loop visual (o modelo não "vê" a página); APIs oficiais continuam sendo a 1ª opção; Cloudflare Browser Rendering não usado.

## Fase 10 — Dashboard e Chat operacional (parcial, dados reais)
- Dashboard (`GET /api/overview`): estado do sistema, modo, tarefas por estado, aprovações pendentes, tarefas recentes, uso de Claude (hoje/mês), conexões, contas Supabase e vínculos. **Nenhum dado fictício**: o que não existe aparece vazio.
- Abas: Dashboard, Chat (com anexos de texto tratados como dado), Tarefas (filtros, evidências, "Reprocessar" para dead-letter), Aprovações, Conexões, Contas Supabase, Executor Local, Auditoria (cadeia verificável no banco), Controle Soberano, Configurações (modo, limites/modelo do Claude, ferramentas on/off, regras R1–R4).
- Fonte única do estado do sistema: KV (`config:state`), espelhado best-effort no banco. A UI antiga que gravava só no banco foi removida.
- **Falta**: aprovação pelo celular (push), vigia automático, criação automática de projeto Supabase, testes E2E de UI.

## Soberania (itens 5–11 do spec)
- Estados ACTIVE/PAUSED/DISABLED/EMERGENCY_LOCKDOWN com falha fechada (leitura falha ⇒ LOCKDOWN). PAUSED bloqueia uso autônomo; DISABLED/LOCKDOWN bloqueiam qualquer uso de credencial do cofre.
- Reativação só pelo dono (MFA aal2), nunca por agente, e só se a integridade passar (hash da Constituição embutida + cadeia de auditoria); falha é negada (409) e auditada.
- Regras `allow` nunca cobrem ações soberanas; o modelo não altera política nem aprova.
- Autoaperfeiçoamento: no repositório do próprio bot, escritas em segurança/motor/API/migrations/docs de segurança/lockfile são negadas; instalar runner no próprio repo é negado; caminhos com `%`, `\` ou controle são rejeitados.
- Claude: chave só no cofre; modelo, teto diário e teto mensal de tokens configuráveis pelo dono; uso contabilizado.
- Testes obrigatórios: suíte "SOBERANIA" (34 testes na API, com verificação por mutação: desligar cada proteção faz o teste falhar).
- **Lacunas honestas**: serviço LEA (Windows) inexistente; revogação de sessões Supabase em DISABLED não é possível com as credenciais atuais; não há caminho administrativo independente do Worker; KV não é transacional; um único agente (sem auditor independente); Cloudflare Queues/Workflows não usados.

## Fase 12 — Soberania reforçada, LEA e login assistido (implementado)
- **Estado atômico**: Durable Object `SovereignDO` (SQLite) guarda o estado soberano com CAS por versão, ledger encadeado por hash e tokens de uso único. Conflito ⇒ 409. Sem o binding `STATE` o sistema cai no KV legado (não atômico) e a tela avisa.
- **Revogação de sessões**: ao virar DISABLED/EMERGENCY_LOCKDOWN o servidor grava `revokedBefore`; todo JWT emitido antes é recusado (401, a UI sai sozinha) e o `/auth/v1/logout?scope=global` é chamado para o dono que agiu.
- **Caminho independente do Worker (break-glass)**: `breakglass.bat`/`scripts/breakglass.mjs` gravam o secret `EXTERNAL_LOCK` pela API da Cloudflare, a partir do seu PC. Persiste LOCKDOWN; o painel não consegue limpar.
- **Auditor independente**: Worker separado (`apps/auditor`) com chave HMAC própria, Constituição fixada por hash e verificação do ledger. Só pode ESCALAR para EMERGENCY_LOCKDOWN, nunca reativar.
- **LEA (Windows/PowerShell 5.1)**: `lea/lea.ps1` + `lea/policy.json` (mesma política em TS e PS, com `selftest`). Classes read/exec/write/denied, pastas autorizadas por dispositivo, jobs de entrega única e revalidados no servidor, recusa tudo fora de ACTIVE. Ferramentas `lea.read` (R1) e `lea.run` (R2, com aprovação).
- **Login assistido**: você entra no site no seu PC (`lea/login.mjs`); só cookies dos domínios concedidos sobem, cifrados no cofre, com validade; o runner efêmero usa ticket de 5 min, uso único; apenas repositórios privados.
- Testes: 157 passando (+8 de Postgres exigem `UOB_TEST_PG`); mutações das proteções detectadas (CAS, revogação, trava externa, kill switch do LEA, ticket, auditor, restrict, revalidação de job, filtro de domínio).
- **Limitações honestas**: o `lea.ps1` não pôde ser executado onde foi escrito (sem PowerShell) — rode `.\lea.ps1 selftest` no Windows antes de usar; refresh tokens do Supabase só são revogados para o dono que acionou (a trava externa não os revoga); o auditor precisa de deploy com `AUDITOR_KEY`; o ticket do login aparece nos inputs do workflow (por isso só repos privados); limites do plano gratuito do Durable Object se aplicam.
- **Pendente**: aprovação pelo celular, vigia automático, criação automática de projeto Supabase.

## Fase 13 — Fila (planejada, ainda NÃO implementada)
Ordem definida pelo dono em 2026-12-01:
1. **Substituto do Durable Object**: store em Supabase/Postgres com troca por versão (CAS) e ledger encadeado; troca MANUAL e auditada entre DO e Supabase (nunca dois estados graváveis ao mesmo tempo); falha de ambos ⇒ LOCKDOWN.
2. **Camada multi-provedor de IA** com Claude como principal e queda automática em cadeia quando faltar crédito/limite (HTTP 400 "credit balance", 402, 429, 5xx): Claude → Gemini → Cloudflare Workers AI → Groq → OpenRouter (`:free`) → DeepSeek. Ordem editável pelo dono.
   - Chaves só no cofre (aba Conexões), nunca no chat; Workers AI usa a própria conta Cloudflare (sem chave nova).
   - Provedores no formato OpenAI-compatível compartilham um adaptador; Claude mantém o seu.
   - Tetos diário/mensal por provedor; uso contabilizado por provedor.
   - Ações de risco (credenciais, código, comandos) continuam exigindo aprovação do dono, independentemente do modelo; modelos gratuitos pequenos têm as ferramentas de escrita desabilitadas por padrão.
   - Aviso de privacidade: camadas gratuitas podem usar prompts para treino; segredos já são redigidos antes do envio.
3. Vigia automático.
4. Aprovação pelo celular.
5. Criação automática de projeto Supabase.

## Fase 13 — Item 1 implementado: substituto do Durable Object (Supabase)
- Migration `0005_sov_store.sql`: schema privado `sov` (fora da API REST), RLS ligado SEM policies, nenhum privilégio para anon/authenticated; acesso só por `public.sov_rpc` (SECURITY DEFINER, `search_path=''`) que exige a chave de acesso (no banco fica só o SHA-256). `public.sov_provision` só aceita o proprietário autenticado com MFA (aal2).
- Chave de acesso derivada do `VAULT_KEY` (HMAC); não há segredo novo a guardar nem a colar em chat; nada do cofre/API keys/tokens é copiado para o substituto.
- Transação otimista serializável (geração global + commit atômico): CAS, tokens de uso único e ledger com a mesma garantia do Durable Object.
- Troca MANUAL e auditada (`/api/system/store/switch`): o destino nunca nasce ACTIVE (piso PAUSED, ou o estado mais severo entre origem/destino; origem ilegível ⇒ LOCKDOWN); o piso de revogação de sessões é levado junto; tokens do LEA não são copiados (re-parear). Armazenamento ativo fora do ar ⇒ bot fecha (LOCKDOWN) mas o dono ainda alcança a troca.
- Testes: 187 (inclui Postgres real: RLS, privilégios, chave errada/ausente, limites, 8 corridas simultâneas ⇒ 1 vencedor). 5 mutações da troca detectadas.
- Aplicação: aba Conexões → Assistente do banco → migration 0005; depois Controle Soberano → Armazenamento → "Preparar substituto".
- Limite honesto: a revisão de advisors/RLS no projeto Supabase REAL não foi possível daqui (a conexão MCP desta sessão só enxerga o projeto ClinicFlow, que não foi tocado). A revisão foi feita no Postgres local com as mesmas migrations; rode o Security Advisor no painel do Supabase após aplicar a 0005.

## Fase 14 — Item 1 implementado: IA em cadeia
- Ordem padrão: Claude → Gemini → Cloudflare Workers AI → Groq → OpenRouter → DeepSeek. Sem crédito/limite/chave, cai para o próximo (cooldown 10 min p/ crédito/auth, 60 s p/ rate limit).
- Chaves entram só por `POST /api/connections/<provedor>` (validadas e seladas no cofre AES-256-GCM); nunca voltam ao navegador. Workers AI usa o binding `[ai]` (sem chave).
- `llm.writeProviders`: provedores fora da lista só podem propor passos de leitura/análise; toda escrita continua exigindo aprovação do dono.
- `GET /api/llm/status` (cadeia, conexão, pausas, último provedor). UI: Configurações → "IA em cadeia".
- Pendentes: 14.2 watchdog, 14.3 aprovação pelo celular, 14.4 criação automática de projeto Supabase.

## Fase 14 — Item 2 implementado: vigia (watchdog)
- Cron (*/5) avalia sinais sem custo extra de KV: hash da Constituição e falhas de tarefas em 15 min (≥5 ⇒ PAUSED, ≥15 ⇒ DISABLED, Constituição divergente ⇒ EMERGENCY_LOCKDOWN).
- Só endurece (`restrict`, ator `watchdog`, auditado); nunca reativa — reativar é exclusivo do dono. Grava `config:watchdog` apenas quando age. `GET /api/watchdog` (dono).

## Fase 14 — Itens 3 e 4 implementados
**14.3 Aviso no celular.** Web Push VAPID (ES256) *sem carga*: o aviso não leva dado algum; aprovar continua exigindo login + MFA (aal2) no painel. Chave VAPID privada cifrada no cofre; endpoints restritos a serviços de push conhecidos (anti-SSRF); aparelhos que cancelam (404/410) são removidos; no máx. 5. Dispara 1× quando um passo entra em `awaiting_approval`. UI: Configurações → "Celular e novos projetos". Service worker: `apps/web/public/sw.js`.
**14.4 Projeto Supabase automático.** `POST /api/supabase/projects` (dono + MFA, sistema ACTIVE, `confirm:true`): conta escolhida com vaga (contagem ao vivo; recusa 409 no limite), senha do banco aleatória só no cofre (`secret:dbpass:<ref>`), nunca devolvida; auditado. Não existe ferramenta autônoma para isso: só o dono cria.

## Correção: índice do KV martelando list() o dia todo
Causa raiz real de "conexões/contas Supabase sumiram": sempre que faltava um índice, qualquer leitura OU escrita tentava `list()` de novo, inclusive em paralelo (vários widgets do painel). Isso varria a cota diária (~1.000/dia no plano grátis) e, uma vez esgotada, cada chamada seguinte tentava de novo e falhava de novo, o dia inteiro.
- Agora: 1ª tentativa de `list()` por prefixo é normal; se vier "cota esgotada", o bot grava `config:listdown` (a data de hoje) e **para de tentar `list()` pelo resto do dia** — passa a responder vazio (nunca solta credencial) em vez de martelar.
- Índice vazio também é gravado (antes só gravava se achasse algo, por isso ficava recalculando à toa quando não havia nada ainda).
- Recuperação: o recálculo diário (madrugada) já limpa isso sozinho; o dono também pode forçar com **Controle Soberano → Reconciliar índices agora** (`POST /api/system/reconcile`, no máx. 1×/10 min).
- O diagnóstico usado para achar isso (`/api/diag/kv`) foi removido depois de confirmar a causa.

## IA em cadeia: mais provedores
Entraram na cadeia de reserva: **OpenAI**, **Mistral**, **Hugging Face** (com chave própria do usuário) e **Pollinations** (gratuito, sem nenhuma chave, serviço público). Nenhum deles tem permissão de escrita por padrão (só leitura/análise); o dono libera em Configurações se quiser.

## Geração de imagem e vídeo
- **Pollinations** (gratuito, sem nenhuma chave): só imagem.
- **Hugging Face** (gratuito, com a chave já usada no chat): imagem e vídeo; a camada gratuita pode "dormir" (503) e pedir nova tentativa.
- **Segmind** (pago, chave própria `SG_...`): imagem e vídeo, cobrado por geração; a senha do banco/chave nunca volta ao navegador.
- `POST /api/media/image` e `/api/media/video` (dono, sistema ACTIVE, 40 gerações/dia): devolve os bytes direto (sem guardar nada no servidor). UI em Configurações → "Gerar imagem e vídeo".
- Krea não tem API própria separada necessária: os modelos Krea de imagem já aparecem dentro do catálogo da Segmind.

### Imagem: Pollinations passou a exigir chave
- O endpoint antigo sem chave (`image.pollinations.ai`) responde 402 ao tráfego do Worker (funciona só em navegador). Trocado pela API nova `gen.pollinations.ai` com chave própria `sk_`/`pk_` (cadastro gratuito em enter.pollinations.ai), guardada cifrada no cofre via painel. Sem chave, a opção fica "sem conexão". Texto em cadeia via Pollinations não foi alterado.

## Canal de proposta para agentes (Claude Code → bot)
- O dono cria, em Configurações → "Canal para agentes", um token `uobp_…` (1–30 dias, mostrado uma vez; no cofre fica só o hash). `POST /api/agent/propose` com esse token cria uma **proposta** (≤10 etapas, ferramentas validadas, 30/dia). A proposta fica parada (`proposed`): nem o motor nem o cron a executam até o dono aceitar em Tarefas (`POST /api/tasks/:id/accept`); depois, políticas e aprovações por etapa seguem valendo.
- O token não alcança nenhuma rota do dono (aprovar, política, estado, conexões, criar tokens). Sistema fora de ACTIVE bloqueia propostas (423); DISABLED/LOCKDOWN invalidam tokens emitidos antes (401). Revogação vale na hora.
- Testes: 5 novos (formato/segredo, proposta parada, isolamento de rotas, revogação/adulteração, limites/kill switch); mutação da trava `proposed` detectada.
- Limites: só propõe ferramentas do Registry (GitHub, Supabase, runner, navegador). Comandos do LEA/PowerShell ainda não passam por aqui (o `lea.ps1` segue sem prova no Windows).

## Fases 6–9 (fechamento)

- **Fase 6 (Motor):** limite de admissão (máx. 8 tarefas vivas, 429 acima), teto de etapas que alteram por agente, propostas de agentes só rodam após aceite do dono.
- **Fase 7 (Runners):** runner efêmero (15 min, token somente leitura) já existente; sem mudança de código nesta rodada.
- **Fase 8 (Agentes):** `packages/engine/src/agents.ts` com papéis, lista de ferramentas por agente, falha fechada quando a ferramenta não tem agente, e Auditor que confere as evidências gravadas (não a palavra do executor). Painel "Agentes especialistas" no Admin (`GET /api/agents`) e selo do Auditor em cada tarefa.
- **Fase 9 (Navegador):** `browser.yml` com Playwright e lista de domínios já existente; sem mudança nesta rodada.

### Desvios aceitos (plano gratuito)
- Sem Cloudflare Queues/Workflows: o motor usa Durable Object + `tick`.
- CPU/memória/rede do runner hospedado não são configuráveis.
- Navegador sem laço visual (só `ui_changed`/`intervention`).
- Seleção de modelo só pela cadeia de provedores, sem decisão por custo.
