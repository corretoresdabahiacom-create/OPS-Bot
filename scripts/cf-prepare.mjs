// Prepara o deploy na Cloudflare de forma idempotente: KV "uob-vault" + secret VAULT_KEY (gerado uma única vez).
import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';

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

const f = 'apps/api/wrangler.toml';
writeFileSync(f, readFileSync(f, 'utf8').replace(/id = "0{32}"/, `id = "${ns.id}"`));

// VAULT_KEY: só cria se não existir (trocar a chave tornaria o cofre ilegível).
const env = { ...process.env, CLOUDFLARE_ACCOUNT_ID: account };
const secrets = JSON.parse(execFileSync('npx', ['wrangler', 'secret', 'list', '--format', 'json'], { cwd: 'apps/api', env, encoding: 'utf8' }) || '[]');
if (!secrets.some((s) => s.name === 'VAULT_KEY')) {
  execFileSync('npx', ['wrangler', 'secret', 'put', 'VAULT_KEY'], { cwd: 'apps/api', env, input: randomBytes(32).toString('base64'), stdio: ['pipe', 'inherit', 'inherit'] });
  console.log('VAULT_KEY criado.');
}
console.log(`pronto: conta ${account}, KV ${ns.id}`);
