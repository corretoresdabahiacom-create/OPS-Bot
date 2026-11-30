# Status de implementação (evidência: `npm test` 51 testes, `npm run typecheck`, `npm run build`, CI + deploy verdes)

| Fase | Status | Situação |
|---|---|---|
| 0 Auditoria | ✅ | Projeto criado do zero. |
| 1 Fundação | ✅ | Monorepo, TS strict, CI, deploy automático (GitHub Actions) no Worker `ops-bot`. |
| 2 Segurança | ✅ | R1–R4, políticas, aprovações (uso único/expiração/fingerprint), kill switch, anti-autoelevação, redação, validador LEA; RLS/MFA(aal2) testados em Postgres real; auditoria encadeada **persistente no banco** (0004). |
| 3 GitHub | ◐ | Conexão por token (várias contas, escolha de repositório, secrets e deploy automáticos). **Falta:** GitHub App/OAuth, abrir branch/PR. |
| 4 Supabase | ✅ | Várias contas, cofre AES-GCM, migrations automáticas com verificação, vínculo projeto→conta. (OAuth opcional.) |
| 5 Cloudflare | ◐ | Token de usuário/conta, publicação automática. **Falta:** DNS/rotas/Workers de projetos do usuário. |
| 6 Execution Engine | ○ | Executar operações aprovadas (branch, PR, migration, deploy) com política+aprovação+auditoria. |
| 7 Runners + LEA | ○ | Regras prontas; falta o serviço Windows. |
| 8 Orquestrador | ○ | Chat + agentes (precisa de chave da Claude API). |
| 9 Browser | ○ | — |
| 10 UI | ◐ | Painel ao vivo, responsivo; falta chat. |
| 11 Produção | ◐ | CI/CD ok; falta auditoria fail-closed em R3/R4, limites de taxa, backups, alertas. |
