#!/usr/bin/env node
// CAMINHO DE ADMINISTRAÇÃO INDEPENDENTE DO WORKER (break-glass).
// Roda no SEU computador, com o SEU token da Cloudflare (variável de ambiente, nunca gravada). Não passa pelo bot, pelo painel nem pelo Supabase.
//   node scripts/breakglass.mjs status
//   node scripts/breakglass.mjs lock [--kill]    trava na hora (secret EXTERNAL_LOCK); --kill também desliga workers.dev e o cron
//   node scripts/breakglass.mjs unlock           remove a trava (o sistema segue em EMERGENCY_LOCKDOWN até você reativar no painel, com MFA e integridade)
// Variáveis: CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID, [BOT_SCRIPT=ops-bot] [AUDITOR_SCRIPT=ops-auditor]
const API = 'https://api.cloudflare.com/client/v4';
export async function cf(fetcher, cfg, method, path, body) {
  const r = await fetcher(`${API}/accounts/${cfg.account}${path}`, { method, headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.success === false) throw new Error(`Cloudflare ${r.status} em ${method} ${path}: ${(j.errors ?? []).map((e) => e.message).join('; ') || 'falhou'}`);
  return j.result;
}
export async function lock(fetcher, cfg, { kill = false, now = new Date() } = {}) {
  const steps = [];
  await cf(fetcher, cfg, 'PUT', `/workers/scripts/${cfg.script}/secrets`, { name: 'EXTERNAL_LOCK', text: now.toISOString(), type: 'secret_text' });
  steps.push('EXTERNAL_LOCK definido: o bot passa a EMERGENCY_LOCKDOWN e todas as sessões anteriores são revogadas.');
  if (kill) {
    await cf(fetcher, cfg, 'POST', `/workers/scripts/${cfg.script}/subdomain`, { enabled: false, previews_enabled: false }); steps.push('workers.dev desligado (o bot some da internet).');
    await cf(fetcher, cfg, 'PUT', `/workers/scripts/${cfg.script}/schedules`, []); steps.push('Cron removido (nada roda sozinho).');
  }
  return steps;
}
export async function unlock(fetcher, cfg) {
  await cf(fetcher, cfg, 'DELETE', `/workers/scripts/${cfg.script}/secrets/EXTERNAL_LOCK`);
  try { await cf(fetcher, cfg, 'POST', `/workers/scripts/${cfg.script}/subdomain`, { enabled: true, previews_enabled: false }); } catch { /* já estava ligado */ }
  return ['Trava removida. O estado do bot continua EMERGENCY_LOCKDOWN: reative no painel (Controle Soberano) com MFA — a verificação de integridade roda.', 'Se você usou --kill, restaure o cron em wrangler.toml (próximo deploy).'];
}
export async function status(fetcher, cfg) {
  const secrets = await cf(fetcher, cfg, 'GET', `/workers/scripts/${cfg.script}/secrets`);
  return { script: cfg.script, trava: secrets.some((s) => s.name === 'EXTERNAL_LOCK'), segredos: secrets.map((s) => s.name) };
}
async function main() {
  const [cmd, ...flags] = process.argv.slice(2);
  const cfg = { token: process.env.CLOUDFLARE_API_TOKEN, account: process.env.CLOUDFLARE_ACCOUNT_ID, script: process.env.BOT_SCRIPT || 'ops-bot' };
  if (!cfg.token || !cfg.account) { console.error('Defina CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID neste terminal (use breakglass.bat, que pede o token sem exibir).'); process.exit(2); }
  if (cmd === 'status') console.log(JSON.stringify(await status(fetch, cfg), null, 2));
  else if (cmd === 'lock') (await lock(fetch, cfg, { kill: flags.includes('--kill') })).forEach((l) => console.log('✔', l));
  else if (cmd === 'unlock') (await unlock(fetch, cfg)).forEach((l) => console.log('✔', l));
  else { console.error('Uso: breakglass.mjs status | lock [--kill] | unlock'); process.exit(1); }
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) main().catch((e) => { console.error('✖', e.message); process.exit(1); });
