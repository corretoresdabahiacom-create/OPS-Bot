// Publica o auditor independente e garante o MESMO AUDITOR_KEY nos dois Workers (gerado uma vez; só existe nos secrets da Cloudflare).
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
const run = (args, input) => execFileSync('npx', ['wrangler', ...args], { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'] });
const sha = readFileSync('docs/CONSTITUTION.sha256', 'utf8').trim().split(/\s+/)[0];
run(['deploy', '--config', 'apps/auditor/wrangler.toml', '--var', `CONSTITUTION_SHA:${sha}`]);
const has = (cfg) => { try { return JSON.parse(run(['secret', 'list', '--format', 'json', ...(cfg ? ['--config', cfg] : [])]) || '[]').some((s) => s.name === 'AUDITOR_KEY'); } catch { return false; } };
if (has() && has('apps/auditor/wrangler.toml')) console.log('AUDITOR_KEY já existe nos dois Workers.');
else { const k = randomBytes(32).toString('base64'); run(['secret', 'put', 'AUDITOR_KEY'], k); run(['secret', 'put', 'AUDITOR_KEY', '--config', 'apps/auditor/wrangler.toml'], k); console.log('AUDITOR_KEY criado nos dois Workers.'); }
