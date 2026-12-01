# Universal Ops Bot

Plataforma autônoma de engenharia/DevOps com controle soberano do proprietário. Monorepo TypeScript strict.

```
apps/web            Painel React + Tailwind v4 (visual futurista)
apps/api            Cloudflare Worker: /health, /api/policy/evaluate, /api/lea/validate
packages/contracts  Tipos compartilhados (Operation, Decision, Approval, AuditEntry…)
packages/security   Risco R1–R4, motor de políticas, aprovações vinculadas, auditoria por hash,
                    kill switch, integridade da Constituição, redação de segredos, validador LEA
migrations/         0001_core_security.sql — multi-tenant, RBAC, RLS, auditoria imutável, estado soberano
docs/               Constituição (+ hash), status, arquitetura, segurança
```

## Rodar (Windows/PowerShell)
```powershell
npm install
npm test          # 35 testes
npm run typecheck
copy apps\web\.env.example apps\web\.env.local   # 1x: URL + chave publishable
npm run dev       # painel em http://localhost:5173 (login + MFA)
cd apps/api; npx wrangler dev   # API local
```

Hash da Constituição v1: `fc2f294502cdef457a9717e362c05c9d39fe70b05c80c9d4c0f6205a974ab985` — configure como secret `CONSTITUTION_HASH` no Worker.

## API local (cofre Supabase)
```powershell
cd apps/api

npx wrangler dev                   # http://localhost:8787
```


## Iniciar (Windows) — um clique
Dê dois cliques em `iniciar.bat`: atualiza o bot a partir do GitHub (preservando `.env.local` e `.dev.vars`), instala dependências e abre o painel.

## LEA, break-glass, auditor e login assistido
- **LEA (Windows)**: na aba *Executor Local* gere o código de pareamento; no PowerShell: `.\lea.ps1 selftest`, `.\lea.ps1 pair -Code XXXX`, `.\lea.ps1 run`.
- **Parada de emergência**: `breakglass.bat` (trava o sistema mesmo com o Worker/painel indisponíveis).
- **Auditor**: `node scripts/cf-auditor.mjs` implanta o Worker auditor (segredo `AUDITOR_KEY`).
- **Login assistido**: aba *Executor Local* → *Login assistido* → `node lea/login.mjs --code XXXX --server <url>` (requer `npm i playwright`).
