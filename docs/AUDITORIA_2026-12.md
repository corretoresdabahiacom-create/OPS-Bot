# Auditoria do Universal Ops Bot — 3 de dezembro de 2026

Escopo: código (API no Worker, motor, segurança, painel), integrações (GitHub, Supabase, Cloudflare, PowerShell/LEA, Firebase), IAs, layout e o fluxo de criar um SaaS com o máximo de autonomia.
Método: leitura do código, testes automáticos, `npm audit` e conferência das chamadas de API na documentação oficial de cada serviço (links no fim).
Limite honesto: o ambiente da auditoria não acessa as contas reais (GitHub, Supabase, Cloudflare) nem o PC do dono. Nada aqui foi testado ao vivo contra essas contas; foi conferido por testes com respostas simuladas e pela documentação oficial.

## Resultado em números
- Testes: 279 passando, 15 pulados (os 15 precisam de um Postgres real), 0 falhando. Typecheck limpo. Build ok.
- `npm audit`: 9 alertas (2 críticos, 4 altos, 3 moderados) → **0** depois de atualizar vite 5→8, vitest 2→5 e wrangler 4.169→4.171. Os alertas estavam só em ferramentas de desenvolvimento/deploy, não no código que roda no site.
- CI e deploy no GitHub: verdes após as correções.

## Problemas encontrados e corrigidos

| # | Área | Problema | Correção |
|---|---|---|---|
| 1 | Supabase | Criar projeto enviava `organization_id` e `region`. A API atual exige `organization_slug`; `organization_id` e `region` estão obsoletos, e `region` foi substituído por `region_selection`. | Envia `organization_slug` e `region_selection: {type:"specific", code}`; lê o `slug` da organização. Teste confere o corpo enviado. |
| 2 | SaaS com login | Depois de publicar, o bot não configurava no Supabase o endereço do site (Site URL e URLs de retorno). Os e-mails de confirmação de cadastro apontariam para `localhost:3000`, o padrão do Supabase. | Nova ferramenta `supabase.auth.urls` (PATCH `/v1/projects/{ref}/config/auth`), preserva as URLs que já existiam, entra no roteiro de SaaS depois do deploy. |
| 3 | Autonomia | No chat de um app, criar repositório e projeto Supabase era **proibido** — exatamente o que o fluxo "Adicionar App → chat do app" pede. | Liberado só para o que o próprio app registrou (repositório dele; conta Supabase dele; só se ainda não tiver projeto). Outro repositório/conta continua bloqueado. |
| 4 | Autonomia | O bot perguntava de novo dados que o app já tinha (conta Supabase, nome do projeto). | Instrução da IA: no chat do app, usar os dados do registro e perguntar só o que faltar. |
| 5 | Motor | Referências `{{s6.url}}` falhavam na validação do plano (o valor de teste não parecia um endereço), então o registro com o endereço do site e a etapa de login eram recusados. | Valor de teste em formato `https://…` para campos que terminam em `url`. |
| 6 | Aprovações | Cada etapa pedia aprovação separada (15 min). Um SaaS de 9 etapas exigia voltar várias vezes. | "Aprovar o plano inteiro": uma aprovação cobre as etapas restantes por 2 h. Regras `deny` continuam negando; ações soberanas (R4) nunca são cobertas; tudo auditado. |
| 7 | IAs | O Gemini padrão era `gemini-2.5-flash`. A página oficial diz que os modelos 2.5 não foram descontinuados, mas o acesso ficou restrito a quem já os usava; chaves novas podem receber 404. | Padrão `gemini-3.5-flash` e **autocorreção**: se o modelo configurado não existir mais, o bot lê a lista de modelos do provedor, escolhe outro, responde e grava a troca (auditado). |
| 8 | IAs | Novas IAs exigiam mudar o código. | Provedor "Outra IA compatível (formato OpenAI)": endereço https público, chave e modelo; conferido em `/models` antes de guardar. Bloqueia http, IP, localhost e rede interna. |
| 9 | Buscar IA | A busca usava `gemini-2.5-flash` com busca do Google. | Tenta os modelos que a documentação atual lista com busca (3.1 Flash-Lite, 3.5 Flash). Se o plano grátis não liberar a busca, mostra a lista base e avisa. |
| 10 | Auditoria | Registros feitos sem a sessão do dono eram descartados em silêncio (imagem/vídeo gerados no chat). | Passam a usar a sessão do dono. |
| 11 | PowerShell | Programas `.cmd`/`.bat` (ex.: `npm.cmd`) passam pelo `cmd.exe`, onde `& | < > ^ %` viram comandos. A política atual já só aceita caracteres seguros, então não havia brecha conhecida. | Segunda trava: argumento com esses caracteres é recusado quando o programa é `.cmd`/`.bat`. **Atualize o LEA no PC** (`.\lea.ps1 update`, conferindo o hash no painel). |
| 12 | Dependências | 9 alertas do `npm audit`. | Atualizadas; 0 alertas. |

## Integrações: o que foi conferido

**GitHub** — criar repositório (`POST /user/repos`), branch, commit em lote (Git Trees/Commits), PR, secrets do Actions (cifrados com a chave pública do repositório), disparo de workflow e leitura das execuções. Formato correto. O deploy do site exige `public/index.html` na branch principal e grava `wrangler.toml` e o workflow de deploy (o token precisa de "Workflows: Read and write").

**Supabase** — listar projetos, criar projeto (corrigido, item 1), chaves do projeto (`/api-keys?reveal=true`, aceita o formato novo publishable/secret e o legado), SQL (`/database/query`), configuração de login (novo, item 2). O projeto é dado como pronto só quando fica ACTIVE. A senha do banco é aleatória e fica só no cofre. Toda tabela criada exige RLS.

**Cloudflare** — secrets do Worker (`PUT /accounts/{id}/workers/scripts/{nome}/secrets` com `type: "secret_text"`) e subdomínio workers.dev (`GET /accounts/{id}/workers/subdomain`, campo `result.subdomain`) conferidos na documentação. O deploy do site é feito pelo GitHub Actions com wrangler.

**PowerShell (LEA)** — sem `Invoke-Expression`; cada comando é "programa + lista de argumentos" de uma lista fechada; tokens são tirados das variáveis de ambiente; executáveis de dentro da pasta do projeto são bloqueados; atalhos/links simbólicos são recusados; backup antes de sobrescrever; atualização só com confirmação e conferência de hash. Trava extra para `.cmd`/`.bat` (item 11).

**Firebase** — **não existe integração**. Aparece só como opção de destino de migração, com aviso de que ainda não é suportado (Firestore guarda documentos, não tabelas, e o acesso é por arquivo de conta de serviço).

**Mídia** — Hugging Face: formato do pedido (`inputs`) e resposta em bytes conferidos; o endereço exato do roteador não estava na página lida. Pollinations: o site bloqueia leitura automática da documentação, então o endereço não pôde ser reconfirmado.

## Fluxo de SaaS (com banco e login), como fica agora
1. `github.repo.create` (nome do app)
2. `supabase.project.create` (conta do app; espera ficar ACTIVE)
3. `supabase.schema.apply` (tabelas com RLS por usuário)
4. `project.scaffold` (arquivos do site em `public/`, branch main de repositório novo)
5. `project.secrets.sync` (chaves do Supabase → secrets do GitHub, sem passar pelo chat)
6. `project.deploy` (Cloudflare Workers pelo GitHub Actions; devolve o endereço)
7. `cloudflare.worker.secrets.sync` (chaves → secrets do Worker)
8. `supabase.auth.urls` (login liberado no endereço publicado) — **novo**
9. `app.registry.upsert` (registra ref do banco e endereço do site)

Com "Aprovar o plano inteiro", o dono aprova uma vez. O que continua dependendo de você, por segurança ou por limite da plataforma: criar as contas (verificação por telefone/captcha), gerar os tokens, aprovar o plano, e revisar o código gerado (o bot não testa o app sozinho; o runner isolado existe, mas não está no roteiro padrão).

## Pendências (não corrigidas nesta auditoria)
- Firebase: sem integração.
- Migração de dados entre bancos: a tela guarda o destino, mas a cópia ainda não existe.
- Testes de Postgres (15) só rodam com um banco real.
- Teste automático do app gerado antes do deploy (o runner isolado existe; falta colocá-lo no roteiro).
- Pollinations: confirmar o endereço da API quando a documentação puder ser lida.

## Fontes oficiais consultadas
- Supabase Management API: criar projeto, listar organizações, chaves, configuração de login: https://supabase.com/docs/reference/api/v1-create-a-project · https://supabase.com/docs/reference/api/v1-list-all-organizations · https://supabase.com/docs/reference/api/v1-get-project-api-keys · https://supabase.com/docs/reference/api/v1-update-auth-service-config · https://supabase.com/docs/guides/integrations/supabase-for-platforms
- Cloudflare: secrets do Worker e subdomínio: https://developers.cloudflare.com/api/resources/workers/subresources/scripts/subresources/secrets/methods/update/ · https://developers.cloudflare.com/api/resources/workers/subresources/subdomains/methods/get/
- Gemini: descontinuações e busca do Google: https://ai.google.dev/gemini-api/docs/deprecations · https://ai.google.dev/gemini-api/docs/generate-content/google-search
- Hugging Face text-to-image: https://huggingface.co/docs/inference-providers/tasks/text-to-image
