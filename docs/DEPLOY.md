# Deploy na Cloudflare

Dois caminhos, ambos publicam o Worker `ops-bot` (config em `wrangler.toml` na raiz):

1. **Botão "Publicar" do Assistente** (recomendado): grava os secrets no GitHub, dispara o workflow `deploy` e cria o `VAULT_KEY`.
2. **Painel da Cloudflare (Workers Builds)**: Build command `npm run build`, Deploy command `npx wrangler deploy`, Root directory `/`, nome do projeto `ops-bot`.
   O "Retry" refaz o build do *mesmo* commit; para pegar mudanças novas, faça um novo push ou "Create deployment" com o último commit.
   Esse caminho não cria o `VAULT_KEY` — crie-o pelo botão Publicar ou em Settings → Variables and secrets.
