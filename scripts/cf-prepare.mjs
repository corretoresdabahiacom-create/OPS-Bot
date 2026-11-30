// Verifica o token antes do deploy. O KV "VAULT" é criado/herdado automaticamente pelo wrangler
// (não fixamos id aqui para os deploys do painel e do GitHub Actions usarem o MESMO cofre).
const token = process.env.CLOUDFLARE_API_TOKEN;
if (!token) { console.log('CLOUDFLARE_API_TOKEN ausente — deploy ignorado.'); process.exit(78); }
const r = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', { headers: { authorization: `Bearer ${token}` } });
const j = await r.json();
if (!j.success) { console.error('Token da Cloudflare inválido.'); process.exit(1); }
console.log('token ok');
