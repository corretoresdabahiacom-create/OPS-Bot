# Deploy automático de um app: o que precisa existir e quem cria

Conferido pelo botão **Verificar preparo agora** na planilha de cada app (só leituras; nunca lê valores de secrets).

| # | Item | Onde fica | Quem cria | Ferramenta |
|---|------|-----------|-----------|------------|
| 1 | Repositório | GitHub | bot (com aprovação) | `github.repo.create` |
| 2 | Arquivos do site em `public/` (com `index.html`) | repositório | bot | `project.scaffold` |
| 3 | `wrangler.toml` e `.github/workflows/deploy.yml` | repositório | bot | `project.deploy` |
| 4 | Secrets `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID` | GitHub (Actions secrets) | bot, com o token Cloudflare do cofre | `project.deploy` |
| 5 | Projeto Supabase | Supabase | bot (conta e nome informados pelo dono) | `supabase.project.create` |
| 6 | Tabelas com RLS | Supabase | bot (SQL revisado) | `supabase.schema.apply` |
| 7 | Secrets `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY` | GitHub (Actions secrets) | bot, direto da API do Supabase (a chave secreta nunca passa por arquivo ou chat) | `project.secrets.sync` |
| 8 | Os mesmos valores como secrets do Worker (runtime) | Cloudflare (Worker) | bot, pela API da Cloudflare, depois que o Worker existe (o passo `wrangler secret put` do fluxo fica só como reserva) | `cloudflare.worker.secrets.sync` |
| 9 | Worker publicado e site respondendo | Cloudflare | GitHub Actions | `project.deploy` |
| 10 | Linha do app no registro | Meus Apps | bot | `app.registry.upsert` |

Variáveis do Worker (não secretas): parâmetro `vars` de `project.deploy`, gravado em `[vars]` no `wrangler.toml` (nomes em MAIÚSCULAS, até 10, sem nada que pareça segredo; nomes como TOKEN/SECRET/API_KEY são recusados). Variáveis do GitHub (Actions variables): o fluxo atual não usa; os valores públicos ficam em `public/supabase-config.js`.

## Build na Cloudflare (Workers Builds) — decisão
O build e o deploy deste fluxo rodam no GitHub Actions (o `deploy.yml` e o `wrangler.toml` são o "build configurado"). A alternativa, Workers Builds (a Cloudflare compila a partir do Git), exige: token de **usuário** (token de conta falha com "Invalid token") com "Workers Builds Configuration: Edit" e "Workers Scripts: Read"; o app do GitHub da Cloudflare instalado uma vez no painel; e desligar o deploy do GitHub Actions para não publicar duas vezes. Não foi implementado: a documentação da API tem dois formatos e não deu para testar daqui.

Permissões dos tokens: GitHub = criar repositório, Contents, **Secrets**, **Workflows**; Cloudflare = modelo "Edit Cloudflare Workers" (+ "Zone DNS Edit" só para DNS).

Pontos ainda não confirmados ao vivo: item 8 (Worker só de arquivos estáticos pode não aceitar secrets) e o deploy completo. O **Caderno de aprendizados** (Meus Apps → Aprendizados do bot) registra o que deu certo ou errado em cada ferramenta; o chat lê isso antes de planejar.
