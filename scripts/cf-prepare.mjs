// Verifica o token antes do deploy (aceita token de usuário e token de conta).
// O KV "VAULT" é criado/herdado automaticamente pelo wrangler: painel e GitHub Actions usam o MESMO cofre.
const token = process.env.CLOUDFLARE_API_TOKEN, account = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!token) { console.log('CLOUDFLARE_API_TOKEN ausente — deploy ignorado.'); process.exit(78); }
const ok = async (url) => { const r = await fetch(url, { headers: { authorization: `Bearer ${token}` } }); const j = await r.json().catch(() => ({})); return j.success && j.result?.status === 'active'; };
if (await ok('https://api.cloudflare.com/client/v4/user/tokens/verify') || (account && await ok(`https://api.cloudflare.com/client/v4/accounts/${account}/tokens/verify`))) console.log('token ok');
else { console.error('Token da Cloudflare inválido ou expirado (verificado como token de usuário e de conta).'); process.exit(1); }
