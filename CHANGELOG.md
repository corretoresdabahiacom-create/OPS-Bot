# Changelog

Datas no formato AAAA-MM-DD. Detalhes em `git log`.

## Segurança: teste de invasão (24/12)
- **Crítico, corrigido:** qualquer conta nova podia criar a própria organização, virar "owner" e usar a API do bot inteira. O Worker agora aceita só a organização do dono (`config:ownerorg` no KV; para zerar, apague essa chave no painel da Cloudflare) e a migration `0006_single_owner` impede uma segunda organização no banco.

## 2026-12-03
- **As 11 diferenças (docs/ROADMAP_11.md), todas implementadas:**
  - Prévia antes da produção + checar e corrigir (1+4): `project.pipeline` grava `deploy.yml` (só publica com `public/index.html`) e `ops-check.yml`; `site.check` roda 3 etapas isoladas (código sem segredos → versão de prévia na Cloudflare, sem mexer na produção → navegador na prévia com testes gravados) e corrige até 2 vezes pela IA na própria branch; `site.promote` junta na branch padrão e confirma o deploy do commit exato.
  - AGENTS.md (6): o chat do app lê o manual do projeto e o mantém atualizado. Logs (7): `cloudflare.worker.logs` (Workers Observability) e `supabase.logs` (endpoint `logs`, fontes fixas); Worker nasce com `[observability] enabled = true`.
  - Varredura de segurança (8): `security.scan` (segredos no repositório, service_role, `.env`, RLS desligado, política aberta para escrita, SECURITY DEFINER sem search_path) barra crítico/alto. Revisor (9): `code.review` manda o diff para outra IA da cadeia e barra só crítico.
  - Geração por fases (2): `project.generate` (1 commit por fase, cada fase vê a anterior). Versões e desfazer (5): `site.rollback` + Meus Apps → Versões.
  - Issues (3): Meus Apps → Issues (rótulo `ops-bot`, só abertas pelo dono) → "Planejar no chat". Testes gravados (11): `site.test.save` + Meus Apps → Testes (senha só pelo secret `OPS_TEST_PASSWORD`). Design (10): Meus Apps → Direção visual (3 propostas em iframes isolados; a escolhida guia o chat).
- Assistente de Conexões: contador passa a 4 itens (a republicação do próprio bot virou opcional e saiu da conta); textos explicam que as conexões são do bot e que cada app novo nasce em Meus Apps; instruções do token do GitHub corrigidas (All repositories + Administration para criar repositórios).
- Cadastro de app: o campo Repositório valida `dono/nome` e o dono igual à conta GitHub, na hora e antes de salvar.
- `/api/publish/*` só aceita o repositório do próprio bot (`SELF_REPO`), com mensagem apontando o caminho certo para publicar apps.

## 2026-12-02
- Cloudflare: nova ferramenta `cloudflare.worker.secrets.sync` (chaves do Supabase para os secrets do Worker pela API da Cloudflare, só depois que o Worker existe; valores nunca em parâmetros, resultado ou log); `project.deploy` aceita `vars` (variáveis não secretas no `wrangler.toml`, validadas); agente `secrets` separado (`project.secrets.sync` + `cloudflare.worker.secrets.sync`); plano de projeto com banco ganhou a etapa s7.
- Preparo para deploy automático por app (`GET /api/apps/:id/checklist`, só leituras): confere repositório, public/index.html, deploy.yml, secrets e variáveis do GitHub (só nomes), Worker e secrets do Worker, projeto Supabase e site, e diz o próximo passo. Caderno de aprendizados (`/api/playbook`): registra o resultado de cada etapa (sem segredos), anotações do dono, e entra no contexto do chat como LIÇÕES APRENDIDAS. Novo `docs/DEPLOY_PASSO_A_PASSO.md`.
- Cloudflare no cadastro do app: campos conta Cloudflare e nome do Worker (cadastro, planilha, tabela e registro do bot); o chat do app só publica com o Worker do app; botão "Verificar permissões do token Cloudflare" (`GET /api/cloudflare/check`, só leituras). Rótulos que parecem token são recusados.
- Painel: todo botão muda de cor ao clicar; botão Editar (nome e limite) nas contas Supabase; menu principal enxuto (Meus Apps, Tarefas, Aprovações, Dashboard) com o resto em "Avançado"; aviso global quando há etapas aguardando aprovação; na planilha do app, a pasta do PC é autorizada com 1 clique (a própria pasta ou a pasta-mãe) e o comando `.\lea.ps1 roots add` aparece pronto para copiar.
- Contas Supabase: o mesmo token não cria conta repetida (atualiza a existente); mesmo nome com token novo troca o token; botão "Remover" em cada conta, "Limpar repetidas e revogadas" e "Apagar do histórico". Recusa remover conta com projeto vinculado.
- Meus Apps vira a tela principal: cadastro completo do app (nome, conta GitHub, repositório, conta Supabase, pasta no PC, site, status) e uma planilha por app com botões que expandem/recolhem cada parte do registro e o chat logo abaixo. O chat do app só propõe ações no repositório, conta GitHub e pasta do app (PowerShell via Executor Local, só dentro da pasta cadastrada). Abas Chat e Conexões e o título "Central de Operações Autônomas" saíram; as Conexões ficam num botão em Meus Apps.
- Registro de Apps (aba "Meus Apps"): grade tipo planilha só com dados públicos (nome, repositório, conta/ref Supabase, site, status); ferramenta `app.registry.upsert` (agente `registry`), exportação CSV para Excel, e Central do app com chat que enxerga só o registro daquele app e só propõe ações no repositório/projeto dele. Segredos são recusados na gravação. Projeto novo termina registrando o app.
- Site com banco: `supabase.project.create` (conta e nome informados pelo dono), `supabase.schema.apply` (SQL com RLS obrigatório), `project.secrets.sync` (chaves para secrets do GitHub/Worker). Motor ganha referências entre etapas (`{{s2.ref}}`).
- Projeto do zero até o ar: `project.deploy` publica site estático (public/) na Cloudflare via GitHub Actions; `project.scaffold` pode gravar em `main` só em repositório novo (<1 h, só commit inicial).
- Corrige "Illegal invocation" nas ferramentas do GitHub/Cloudflare no Worker (fetch nativo chamado como método): todos os fetch são embrulhados.
- Chat: quando o plano da IA é recusado, a resposta passa a dizer "Não criei nenhuma tarefa" + motivo, em vez de manter o texto otimista da IA.
- Chat: a IA só propõe. Se o texto dela disser que algo foi criado/feito, o painel acrescenta aviso de que nada foi executado (e instrução do sistema proíbe a afirmação).
- Chat: troca automática de IA. Se a IA que respondeu só pode ler (e propôs escrita), ou entregou plano inválido/cortado após 1 reparo, o bot tenta a próxima da cadeia na mesma conversa.
- Chat: limite de saída da IA sobe de 1500 para 4000 tokens (projetos com vários arquivos eram cortados); JSON cortado leva 1 nova tentativa e nunca é mostrado cru no painel.
- Corrige "text.slice is not a function" no chat: respostas de IA em objeto ou lista (Workers AI/Mistral) são normalizadas para texto.
- `wrangler.toml`: KV `VAULT` fixado no namespace `uob-vault`.

## 2026-12-01
- Geração de projetos a partir de linguagem natural: `github.repo.create` + `project.scaffold` (varredura de segredos, sem workflows/.env/scripts de instalação).
- Conector Cloudflare completo: Workers, publicações, namespaces KV (sem valores), zonas, DNS (listar e criar/atualizar com aprovação).
- Documentação: DATA_MODEL, EXECUTION_ENGINE, API, CHANGELOG.
- Fases 6–9: agentes especialistas, Auditor independente, limite de 8 tarefas vivas, painel "Agentes especialistas".
- Canal para agentes (só propõe; dono aceita) com tokens de hash único.
- Mídia: Pollinations passa a usar a API nova com chave própria; Hugging Face e Segmind.
- IA em cadeia: Claude, Gemini, Workers AI, Groq, OpenRouter, DeepSeek, OpenAI, Mistral.
- Cota do KV: índices em vez de `list()`, reconciliação diária.
- Vigia automático; aviso push sem dados; criação de projeto Supabase com confirmação e limite.
- Fase 13: cópia reserva do estado soberano no Supabase (`sov`, migration 0005).
- Fase 12: estado atômico (Durable Object), revogação de sessões, break-glass, auditor independente, LEA para Windows (`lea.ps1`, selftest com 75 casos).
- Fase 11: auditoria final e relatório.

## 2026-11-30
- Fases 6–10: motor de execução, runners efêmeros, navegador Playwright, dashboard e Controle Soberano.
- Auditoria persistente encadeada (migration 0004).
- Várias contas GitHub/Cloudflare/Supabase.
- Deploy via GitHub Actions para Cloudflare Workers.

- fix(apps): nome do app aceita acentos (ex.: "Calendário"); o id é gerado sem acento. O formulário de cadastro marca em vermelho o campo errado, com a explicação logo abaixo, e só habilita "Salvar" quando tudo está certo. Avisa quando o endereço do site é o painel do Cloudflare.
- feat(apps): basta informar o nome do app e o dono do GitHub: o repositório vira `dono/nome-do-app` e o Worker usa o nome do app (maiúsculas e acentos são corrigidos sozinhos).
- refactor(ui): menu sem "Avançado" (Dashboard no topo, Meus Apps logo abaixo); "Contas Supabase" saiu do menu (já existe nas Conexões); Meus Apps ganhou "Listar apps" com busca; "Adicionar App" pede só o nome e o mínimo de GitHub, Supabase e Cloudflare; as Conexões (tokens) agora ficam na tela de cada app.
- fix(ui): botão "Conexões (tokens)" de volta no topo de Meus Apps (e aviso no cadastro); nome vazio não fica vermelho antes de digitar.
- refactor(ui): Conexões sem a etapa "Republicar o próprio bot" (o bot se atualiza pela pipeline do GitHub); só ficam as conexões.
- feat(apps): "Adicionar App" com o token de cada serviço na própria seção (GitHub fine-grained, Supabase, Cloudflare), botão Conectar que valida e guarda no cofre, lista dos projetos que a conta Supabase já tem; seção "Banco de dados · migrar" (DE banco atual → PARA Supabase ou Neon com nome, conta e token; Firebase explicado e ainda não migrado). Nova conexão Neon (verifica a API key e lista projetos).
- refactor(ui): Assistente de Conexões saiu de Meus Apps e da tela do app (os tokens ficam no cadastro de cada app); fica recolhido em Configurações → "Tokens salvos" só para revogar ou trocar.
- feat(ui): Chat de volta no menu (abaixo do Dashboard), com barra lateral no estilo do Claude: botão Menu abre/fecha o menu principal e, abaixo, a lista de projetos; clicar num projeto abre o chat dele (Chat geral para assuntos sem projeto). A conversa de cada projeto é mantida enquanto a página estiver aberta.
- feat(chat): conversas salvas no servidor por 30 dias (`/api/chats/:projeto`, segredos removidos, a KV apaga sozinha no 30º dia); a tela mostra quantos dias faltam, oferece "Baixar" (.md) e, no último dia, um aviso para baixar a conversa antes de ser apagada.
- feat(ui): modo claro e modo escuro (botão na barra lateral e no menu do celular; a escolha fica salva no navegador e segue o sistema na primeira vez). Correções de layout: caixa "Sistema" não fica mais cortada (barra lateral rola), Conexões do Dashboard sem textos estourando e sem repetidas/revogadas, tabela da Auditoria com colunas separadas e datas curtas, card "Meus Apps" no lugar de "Projetos vinculados".
- feat(tarefas): "Limpar" em tarefas concluídas, canceladas, com falha ou bloqueadas (sai do painel e do Dashboard; continua guardada e auditada, `POST /api/tasks/:id/clear`, `GET /api/tasks?all=1` mostra tudo). Em falha/bloqueio: "Tentar de novo" e "Corrigir com o bot" (abre o chat do projeto com o erro já escrito para o bot propor a correção).
- feat(auditoria): opções por linha: "Tentar" (refaz a tarefa ou abre a tela onde a ação falhou), "Corrigir" (o bot explica e propõe a correção no Chat) e "Limpar" (só esconde a linha; a trilha encadeada no banco não muda). "Limpar todos os ok" e "Mostrar limpas".
- fix(autonomia): "Avançado" e "Por políticas" faziam a mesma coisa (sem regras, tudo pedia aprovação). Agora: Conservador = tudo pede; Avançado = alterações reversíveis fora de produção (branch, arquivos na branch, PR, testes) seguem sem pedir, comandos no PC/instalar pacotes/deploy/chaves/banco continuam pedindo; Por políticas = só o que as regras liberarem. Tela com a explicação de cada modo e o modo ativo destacado.
- fix(ui): botões do Controle Soberano com cor cheia (legíveis no modo claro) e "● atual" no estado vigente.
- feat(ia): escolha da IA pela tarefa no chat (texto, programação, SaaS, imagem, vídeo), com chave para desligar e voltar à ordem manual; "Buscar IA" (Gemini + busca Google, só IAs com chave grátis e sem cartão; sem Gemini, lista base) nos quadros IA em cadeia e Gerar imagem e vídeo (`POST /api/ai/discover`, `GET /api/ai/rank`, `POST /api/ai/auto`).
- feat(chat): pedidos de imagem/vídeo no Chat geral e no de cada projeto geram a mídia com o melhor provedor conectado e mostram na conversa (guardada 30 dias, `GET /api/media/file/:id`). O chat não exige mais a Claude: qualquer IA de texto conectada serve.
- refactor(ui): "Celular e novos projetos" virou "Avisos no celular (do próprio bot)"; a criação de projeto Supabase saiu dali (o banco de cada app é criado pelo chat do app).
- audit(2026-12-03): ver docs/AUDITORIA_2026-12.md. Supabase com `organization_slug`/`region_selection`; nova ferramenta `supabase.auth.urls` (login no endereço publicado) no roteiro de SaaS; chat do app pode criar o repositório e o banco do próprio app; "Aprovar o plano inteiro" (2 h; R4 e deny continuam valendo); autocorreção de modelo de IA; provedor "Outra IA compatível (formato OpenAI)"; Gemini padrão `gemini-3.5-flash`; auditoria de mídia no chat com a sessão do dono; LEA com trava extra para `.cmd`/`.bat`; vite 8, vitest 5, wrangler 4.171 (npm audit 0).
