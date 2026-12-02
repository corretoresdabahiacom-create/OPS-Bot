# Motor de execução

Código: `packages/engine/src/index.ts` e `agents.ts`. O motor não conhece credenciais: cada ferramenta pede o que precisa por "portas" (`apps/api/src/tools.ts`).

## Plano
Uma tarefa é um DAG de até 20 etapas. `validatePlan` recusa: ferramenta desconhecida, parâmetros inválidos, ids repetidos, dependência inexistente ou circular, ferramenta sem agente habilitado e agente acima do teto de etapas que alteram algo.

## Ciclo de uma etapa
1. **Dependências** concluídas.
2. **Política** (`evaluate`, pacote `security`): decide `allow`, `needs_approval` ou `deny`, conforme risco, ambiente, estado soberano e modo de autonomia. Estado diferente de `ACTIVE` bloqueia.
3. **Aprovação** (se exigida): uso único, presa à operação (impressão digital), validade de 15 min, exige MFA do dono.
4. **Execução** com timeout; erros recuperáveis (5xx, 429, timeout, rede) têm retry com backoff, até `maxAttempts` (máx. 5).
5. **`check()`**: ferramentas que alteram algo consultam o estado remoto antes de qualquer repetição (idempotência). Se o efeito já existe, a etapa é dada como feita.
6. **`verify()`**: confirma o resultado; grava evidência (hash) em `evidence[]`.

## Estados
Etapa: `pending`, `awaiting_approval`, `running`, `done`, `failed`, `blocked`. Tarefa: `running`, `awaiting_approval`, `done`, `failed`, `cancelled`, `intervention_required`. Falha vira dead-letter; `retryFailed` recoloca na fila e exige nova aprovação.

## Agentes e Auditor (`agents.ts`)
Cada ferramenta pertence a um agente com lista de ferramentas e teto de etapas que alteram. Nenhum agente aprova nem amplia as próprias permissões. Quando todas as etapas terminam, o Auditor confere as evidências gravadas (não o que o executor diz) e registra o veredito em `task.audit`.

## Controles de entrada
- Máximo de 8 tarefas vivas (HTTP 429 acima).
- Tarefas propostas por agentes (`proposed=true`) ficam paradas até o dono aceitar; `tick` não executa nada nelas.
- Execução em lotes limitados por orçamento de tempo; o cron (a cada 5 min) retoma tarefas longas (`resume`).
- Lease evita dois executores na mesma tarefa.

## Ferramentas atuais
`github.repo.read`, `github.repo.create`, `project.scaffold`, `github.branch.create`, `github.file.put`, `github.pr.open`, `github.deploy`, `github.runner.install`, `runner.run`, `supabase.migrations.status`, `supabase.migrations.apply`, `cloudflare.url`, `cloudflare.workers.list`, `cloudflare.deployments`, `cloudflare.kv.list`, `cloudflare.zones`, `cloudflare.dns.list`, `cloudflare.dns.upsert` (única que altera: exige aprovação), além das de navegador e LEA.

**Projeto novo a partir de texto:** o chat monta o plano `github.repo.create` → `project.scaffold` (até 25 arquivos num único commit) → `github.pr.open`. Os arquivos passam por varredura de segredos e recusam `.github/`, `.env`, chaves e scripts de instalação automática. O repositório do próprio bot nunca é alvo. Gravar direto em `main` só é aceito em repositório criado há menos de 1 hora e ainda com o commit inicial.

**Site estático no ar:** `github.repo.create` → `project.scaffold` (branch `main`, arquivos em `public/` com `index.html`) → `project.deploy`. O deploy grava `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID` como secrets cifrados do repositório, adiciona `wrangler.toml` e `.github/workflows/deploy.yml` (conteúdo fixo, não vem da IA), espera o Actions terminar e devolve a URL `workers.dev`. Exige que o repositório seja da conta GitHub conectada e que o token tenha as permissões "Secrets" e "Workflows". Não testa o código do projeto.

## Referências entre etapas
Um parâmetro pode ser `"{{s2.ref}}"`: o motor troca pelo campo `ref` do resultado da etapa `s2` só depois que ela termina, **antes** da política e da aprovação (a aprovação fica presa ao valor real). A etapa citada precisa estar em `dependsOn`; se o campo não existir, a etapa falha sem executar. Na validação do plano, o valor de exemplo é usado só para checar o formato.

## Site com banco de dados (Supabase)
Fluxo, cada etapa com aprovação: `github.repo.create` → `supabase.project.create` (o dono informa a conta e o nome; o bot nunca assume) → `supabase.schema.apply` (SQL revisado: RLS obrigatório, sem GRANT/DROP/política aberta para anon) → `project.scaffold` → `project.secrets.sync` (URL, chave pública e chave secreta vão cifradas para os secrets do GitHub; só URL e chave pública entram em `public/supabase-config.js`; a chave secreta nunca vai para arquivo, chat ou log; o deploy a repassa ao Worker) → `project.deploy` (aceita `vars`, variáveis não secretas no `wrangler.toml`) → `cloudflare.worker.secrets.sync` (envia as chaves aos secrets do Worker pela API, depois que ele existe) → `app.registry.upsert`.
