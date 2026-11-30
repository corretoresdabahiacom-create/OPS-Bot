// Depois do deploy: cria o secret VAULT_KEY uma única vez (trocar a chave tornaria o cofre ilegível).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
const run = (args, input) => execFileSync('npx', ['wrangler', ...args], { cwd: 'apps/api', encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'] });
let has = false;
try { has = JSON.parse(run(['secret', 'list', '--format', 'json']) || '[]').some((s) => s.name === 'VAULT_KEY'); } catch { /* worker recém-criado */ }
if (has) console.log('VAULT_KEY já existe.');
else { run(['secret', 'put', 'VAULT_KEY'], randomBytes(32).toString('base64')); console.log('VAULT_KEY criado.'); }
