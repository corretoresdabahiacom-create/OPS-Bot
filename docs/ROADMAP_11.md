# Roteiro: as 11 diferenças (decidido em 03/12/2026)

Origem: comparação com Lovable, Bolt.new/bolt.diy, Dyad, Cloudflare VibeSDK, OpenHands e GitHub Copilot coding agent.
Regra: implementar tudo, na ordem abaixo, mantendo o que o bot tem de único (kill switch soberano, auditoria encadeada, aprovação do dono, contas grátis do próprio dono).

## As 11 diferenças
| # | O que | Inspiração | Grátis? |
|---|---|---|---|
| 1 | Checar e corrigir o código antes de entregar (build/testes/erros da página; corrige até 2x) | Dyad, bolt.diy, VibeSDK | sim (minutos do Actions) |
| 2 | Gerar o app em fases (plano do app → uma fase por vez, cada uma checada) | VibeSDK | sim |
| 3 | Trabalhar a partir de issues do GitHub (rótulo "ops-bot" → plano proposto; comentário no PR → correção) | Copilot coding agent, OpenHands | sim |
| 4 | Prévia antes da produção (versão de prévia no workers.dev, print, aprovação, depois produção) | Cloudflare Preview URLs | sim |
| 5 | Histórico de versões e "Desfazer" (reverter commit + voltar Worker) | Bolt, Dyad | sim |
| 6 | Instruções próprias de cada projeto (AGENTS.md no repositório) | Copilot, OpenHands | sim |
| 7 | Ler logs para achar a causa dos erros (Worker e Supabase, só leitura) | Lovable (chat mode), Supabase MCP | sim |
| 8 | Verificação de segurança antes de publicar (RLS, políticas abertas, segredos no site, login) | Lovable Security Scan | sim |
| 9 | Revisor de código automático (segunda IA revisa antes do PR/deploy) | VibeSDK (code review) | sim |
| 10 | Três propostas de visual antes de construir | Lovable design directions | sim |
| 11 | Testes gravados a partir da prévia (cadastrar/entrar/salvar/recarregar em todo deploy) | Dyad (Playwright) | sim |

## Situação (03/12/2026)
Todos os 11 itens implementados e testados. Ferramentas: `project.pipeline`, `site.check`, `site.promote` (1+4); AGENTS.md no chat do app, `cloudflare.worker.logs`, `supabase.logs` (6+7); `security.scan`, `code.review` (8+9); `project.generate`, `site.rollback` (2+5); Issues, `site.test.save`, Direção visual (3+11+10).
Limites honestos: comentário `/ops` em PR não foi feito (exigiria webhook público); a "segunda IA" do revisor é outra da sua cadeia quando houver mais de uma conectada; a varredura confere padrões conhecidos, não substitui auditoria humana.

## Ordem
1. Itens 1 + 4 · 2. Itens 6 + 7 · 3. Itens 8 + 9 · 4. Itens 2 + 5 · 5. Itens 3 + 11 + 10

## O que NÃO copiar agora
- Trabalho em equipe/multiusuário: o bot é de um dono só, por segurança.
- Branching do Supabase: não está no plano grátis (alternativa: segundo projeto ou Neon, conferir limites).
- Plataforma estilo VibeSDK (Workers for Platforms): exige plano pago de Workers.
- Domínio próprio e e-mails com marca: dependem de comprar domínio.
