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
| 8 | Os mesmos valores como secrets do Worker | Cloudflare (Worker) | o fluxo de deploy (`wrangler secret put`, `continue-on-error`) | `project.deploy` |
| 9 | Worker publicado e site respondendo | Cloudflare | GitHub Actions | `project.deploy` |
| 10 | Linha do app no registro | Meus Apps | bot | `app.registry.upsert` |

Variáveis do GitHub (Actions variables): **o fluxo atual não usa**; os valores públicos ficam em `public/supabase-config.js`.

Permissões dos tokens: GitHub = criar repositório, Contents, **Secrets**, **Workflows**; Cloudflare = modelo "Edit Cloudflare Workers" (+ "Zone DNS Edit" só para DNS).

Pontos ainda não confirmados ao vivo: item 8 (Worker só de arquivos estáticos pode não aceitar secrets) e o deploy completo. O **Caderno de aprendizados** (Meus Apps → Aprendizados do bot) registra o que deu certo ou errado em cada ferramenta; o chat lê isso antes de planejar.
