# API

Base: `https://ops-bot.corretoresdabahia-com.workers.dev`. JSON. Erros: `{ "error": "mensagem" }`.

## Autenticação
- **Dono**: sessão do Supabase Auth com MFA (aal2). Exigida em tudo que não está em "Públicas" ou "Dispositivos/agentes".
- **Agente**: token `uobp_<id>.<segredo>`, só em `POST /api/agent/propose`.
- **LEA**: token do dispositivo pareado.
- Estado `PAUSED` responde 423; `DISABLED`/`LOCKDOWN` invalidam sessões e tokens anteriores (401).

## Públicas
`GET /health` · `POST /api/policy/evaluate` · `POST /api/lea/validate` · `GET /api/lea/script` · `GET /api/lea/policy` · `/api/auditor/witness`, `/api/auditor/lock` (chave própria).

## Dispositivos e agentes
`POST /api/lea/pair/complete` · `GET /api/lea/poll` · `POST /api/lea/result` · `GET /api/browser/session/fetch` (ticket de uso único) · `POST /api/browser/session/upload` · `POST /api/agent/propose` (só propõe; limite de 30/dia).

## Dono
| Área | Rotas |
|---|---|
| Painel | `GET /api/overview`, `/api/system/state` (GET/POST), `/api/system/store*`, `POST /api/system/reconcile`, `GET /api/watchdog`, `GET /api/agents` |
| Conexões | `GET /api/connections`, `POST/DELETE /api/connections/:provider[/:id]` (github, cloudflare, anthropic, gemini, groq, openrouter, deepseek, openai, mistral, huggingface, segmind, pollinations) |
| Supabase | `GET/POST /api/supabase/accounts`, `/api/supabase/accounts/:id[/projects\|refresh\|migrations]`, `GET /api/supabase/suggest`, `POST /api/supabase/projects`, `GET/POST /api/bindings` |
| Chat e tarefas | `POST /api/chat`, `GET/POST /api/tasks`, `GET /api/tasks/:id` e ações (aprovar, rejeitar, cancelar, retomar, `accept`), `GET /api/tools`, `GET /api/evidence/:key`, conversas `GET/PUT/DELETE /api/chats/:projeto` (guardadas 30 dias, sem segredos), IAs `GET /api/ai/rank`, `POST /api/ai/discover`, `POST /api/ai/auto`, mídia do chat `GET /api/media/file/:id`, aprovar o plano inteiro `POST /api/tasks/:id/approve-plan` (2 h; R4 e deny continuam valendo), IA compatível `POST /api/connections/compat {label, token, baseUrl, model?}` |
| Política | `GET/POST /api/policy` |
| LEA e navegador | `POST /api/lea/pair`, `GET /api/lea/devices`, `DELETE /api/lea/devices/:id`, `POST /api/browser/grants`, `GET/DELETE /api/browser/sessions[/:id]` |
| Agentes | `GET/POST /api/agent/tokens`, `DELETE /api/agent/tokens/:id` |
| Publicação | `POST /api/publish/start`, `/api/publish/finish`, `GET /api/publish/status` |
| IA e mídia | `GET /api/llm/status`, `GET /api/media/status`, `POST /api/media/image`, `/api/media/video` |
| Push | `GET /api/push/key`, `POST/DELETE /api/push/subscribe` |

Lista autoritativa: `apps/api/src/index.ts`. Cobertura de teste: `packages/engine/test/api-tasks.test.ts`.

## Registro de apps (somente proprietário, MFA)
- `GET /api/apps` lista; `POST /api/apps` grava/atualiza (name, repo?, githubAccount?, localFolder?, supabaseAccount?, supabaseRef?, siteUrl?, status?, notes?); `DELETE /api/apps/:id` remove só do registro; `GET /api/apps/export` baixa CSV (separador `;`, abre no Excel).
- Valores com cara de segredo (chaves, tokens, "senha: ...") são recusados com 400.
- `POST /api/chat` aceita `appId`: o contexto passa a ser só o registro desse app e planos que mirem outro repositório/projeto são recusados.
- Com `appId`, `lea.read`/`lea.run` só valem com `cwd` dentro de `localFolder`, e repositórios precisam ser da `githubAccount` do app. `POST /api/apps` substitui o registro inteiro (permite limpar campos); a ferramenta `app.registry.upsert` do bot mescla.
- Campos `cloudflareAccount` e `workerName` no registro; com `appId`, `project.deploy` exige `name` = `workerName`. `GET /api/cloudflare/check` (proprietário) testa, só com leituras, se o token alcança Workers, KV e zonas.
- `GET /api/apps/:id/versions`: últimos 15 commits da branch padrão com o deploy de cada um e qual está no ar (`live`). Voltar = `POST /api/tasks` com a etapa `site.rollback` (pede aprovação).
- `GET /api/apps/:id/issues`: issues abertas com rótulo `ops-bot` criadas pelo dono do repositório (as de outras pessoas só são contadas em `ignored`).
- `GET /api/apps/:id/tests`: testes `tests/ops/*.json` da branch padrão, com validação do formato, e o link dos secrets do repositório.
- `GET|POST|PUT|DELETE /api/apps/:id/design`: `POST {brief}` gera 3 propostas (nada é salvo); `PUT` salva a escolhida (HTML limpo de novo no servidor); `GET` devolve a escolhida; `DELETE` remove.
- `GET /api/apps/:id/checklist` (proprietário): preparo para o deploy, só leituras. `GET /api/playbook`, `POST /api/playbook/notes`, `DELETE /api/playbook/notes/:id`: caderno de aprendizados (redigido; lido pelo chat).
