// Prepara o deploy na Cloudflare de forma idempotente: cria o KV "uob-vault" e grava o id no wrangler.toml.
import { readFileSync, writeFileSync } from 'node:fs';

const token = process.env.CLOUDFLARE_API_TOKEN;
if (!token) { console.log('CLOUDFLARE_API_TOKEN ausente — deploy ignorado.'); process.exit(78); }
const H = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
const cf = async (path, init) => {
  const r = await fetch(`https://api.cloudflare.com/client/v4${path}`, { headers: H, ...init });
  const j = await r.json();
  if (!j.success) throw new Error(`${path}: ${j.errors?.map((e) => e.message).join('; ')}`);
  return j.result;
};

let account = process.env.CLOUDFLARE_ACCOUNT_ID;
if (!account) {
  const accs = await cf('/accounts');
  if (accs.length !== 1) throw new Error('Defina CLOUDFLARE_ACCOUNT_ID (token enxerga ' + accs.length + ' contas).');
  account = accs[0].id;
}
const nss = await cf(`/accounts/${account}/storage/kv/namespaces?per_page=100`);
let ns = nss.find((n) => n.title === 'uob-vault');
if (!ns) ns = await cf(`/accounts/${account}/storage/kv/namespaces`, { method: 'POST', body: JSON.stringify({ title: 'uob-vault' }) });

const f = 'wrangler.toml';
let toml = readFileSync(f, 'utf8');
toml = /binding = "VAULT"\s*\nid = "[0-9a-f]{32}"/.test(toml) ? toml.replace(/(binding = "VAULT"\s*\nid = ")[0-9a-f]{32}"/, `$1${ns.id}"`) : toml.replace('binding = "VAULT"', `binding = "VAULT"\nid = "${ns.id}"`);
writeFileSync(f, toml);

console.log(`pronto: conta ${account}, KV ${ns.id}`);
