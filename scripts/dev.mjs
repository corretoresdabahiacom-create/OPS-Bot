// Sobe API (Worker local) + painel e prepara arquivos locais automaticamente.
import { existsSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
// A config do Worker foi para a raiz: reaproveita a chave local antiga (os dados locais antigos precisam ser recadastrados).
if (!existsSync('.dev.vars') && existsSync('apps/api/.dev.vars')) { copyFileSync('apps/api/.dev.vars', '.dev.vars'); console.log('[setup] .dev.vars movido para a raiz.'); }
if (!existsSync('.dev.vars')) {
  writeFileSync('.dev.vars', `VAULT_KEY=${randomBytes(32).toString('base64')}\n`);
  console.log('[setup] VAULT_KEY gerada em .dev.vars (local, não versionado).');
}
if (!existsSync('apps/web/.env.local')) { copyFileSync('apps/web/.env.example', 'apps/web/.env.local'); console.log('[setup] apps/web/.env.local criado.'); }
// O Worker exige a pasta de estáticos; em dev o painel vem do Vite, então basta existir.
mkdirSync('apps/web/dist', { recursive: true });
const run = (name, args, cwd) => {
  const p = spawn('npx', args, { cwd, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const out = (d) => String(d).split('\n').filter(Boolean).forEach((l) => console.log(`[${name}] ${l}`));
  p.stdout.on('data', out); p.stderr.on('data', out);
  p.on('exit', (c) => console.log(`[${name}] encerrou (${c})`));
  return p;
};
const api = run('api', ['wrangler', 'dev', '--port', '8787', '--var', 'ENVIRONMENT:development'], '.');
const web = run('web', ['vite'], 'apps/web');
process.on('SIGINT', () => { api.kill(); web.kill(); process.exit(0); });
