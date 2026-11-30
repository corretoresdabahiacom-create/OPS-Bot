# Segurança
- Agentes nunca recebem tokens; o Credential Broker injeta credenciais temporárias no executor.
- `redact()` aplicado em auditoria e erros da API. `.env` ignorado no Git; frontend só usa chaves publishable.
- LEA: allowlist de executáveis, bloqueio de encadeamento (`; & | \` $(`), redirecionamento, iex/download, `-EncodedCommand`, remoção, force push, diretórios fora do escopo.
- Conteúdo externo é dado não confiável: nunca autoriza operações.
