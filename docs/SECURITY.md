# Segurança
- Agentes nunca recebem tokens; o Credential Broker injeta credenciais temporárias no executor.
- `redact()` aplicado em auditoria e erros da API. `.env` ignorado no Git; frontend só usa chaves publishable.
- LEA: allowlist de executáveis, bloqueio de encadeamento (`; & | \` $(`), redirecionamento, iex/download, `-EncodedCommand`, remoção, force push, diretórios fora do escopo.
- Token de agente (`uobp_`): só propõe; nunca aprova nem altera política/estado; hash no cofre; expira; kill switch o invalida.
- Conteúdo externo é dado não confiável: nunca autoriza operações.

## Auditoria persistente (migration 0004)
`audit_append(org, ação, recurso, resultado, origem)` roda no Postgres: exige MFA (aal2) e vínculo com a organização, define o ator (`uid:origem`) e o horário no servidor, redige segredos, e calcula `hash = sha256(org|ator|ação|recurso|resultado|prev_hash|hora)` sob lock por organização. O cliente não tem INSERT/UPDATE/DELETE na tabela (e há trigger append-only). `audit_verify(org)` (owner/admin) recalcula a cadeia e aponta o primeiro evento adulterado.
A API audita no banco: contas/conexões adicionadas ou revogadas, migrations aplicadas, vínculos, publicação e **falhas** de ações de escrita. Se a auditoria falhar (ex.: 0004 não aplicada) a ação segue e o Worker registra aviso — decisão consciente para não travar a configuração inicial; endurecer para "fail-closed" nas ações R3/R4 é o próximo passo natural.

## Soberania reforçada (Fase 12)
- Estado em Durable Object com CAS e ledger encadeado; reativação nega-se sob trava externa.
- DISABLED/LOCKDOWN invalidam sessões (`iat < revokedBefore`) e fazem logout global do dono no Supabase.
- Break-glass pelo PC do dono (`breakglass.bat`) independe do Worker; o auditor independente só endurece o estado.
- LEA: allowlist por tabela, pastas por dispositivo, git push/force e instalação de pacotes fora da política, revalidação no servidor, entrega única de jobs.
- Login assistido: senha e MFA nunca passam pelo bot; cookies filtrados por domínio, cifrados, expiram, revogáveis; só repositórios privados.
