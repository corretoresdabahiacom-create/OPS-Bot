#!/usr/bin/env node
// LOGIN ASSISTIDO — VOCÊ entra na sua conta num navegador aberto no SEU PC; o bot nunca vê a senha.
// Só o estado de sessão (cookies/localStorage) dos domínios que VOCÊ autorizou no painel é enviado, e só depois da sua confirmação.
// Uso (PowerShell, dentro da pasta lea):  npm i playwright ; npx playwright install chromium ; node login.mjs CODIGO https://github.com/login
import { chromium } from 'playwright';
import { createInterface } from 'node:readline/promises';
const [code, start, server = 'https://ops-bot.corretoresdabahia-com.workers.dev'] = process.argv.slice(2);
if (!code || !start) { console.error('Uso: node login.mjs CODIGO URL_DE_LOGIN [servidor]'); process.exit(2); }
const rl = createInterface({ input: process.stdin, output: process.stdout });
const domainOk = (h, ds) => ds.some((d) => h === d || h.endsWith('.' + d));
export function filterState(state, domains) {
  return {
    cookies: (state.cookies ?? []).filter((c) => domainOk(String(c.domain).replace(/^\./, '').toLowerCase(), domains)),
    origins: (state.origins ?? []).filter((o) => { try { const u = new URL(o.origin); return u.protocol === 'https:' && domainOk(u.hostname, domains); } catch { return false; } }),
  };
}
const browser = await chromium.launch({ headless: false });
const ctx = await browser.newContext(); const page = await ctx.newPage();
await page.goto(start);
console.log('\n1) Entre na sua conta na janela que abriu (senha, MFA, tudo por sua conta).\n2) Quando estiver logado, volte aqui e pressione ENTER.');
await rl.question('');
const host = new URL(start).hostname; const parts = host.split('.'); const domain = parts.slice(-2).join('.');
const filtered = filterState(await ctx.storageState(), [domain]);
await browser.close();
console.log(`\nSerá enviado: ${filtered.cookies.length} cookies e ${filtered.origins.length} origens de ${domain} (nomes dos cookies: ${[...new Set(filtered.cookies.map((c) => c.name))].slice(0, 12).join(', ')}).`);
if (!/^(s|y)/i.test(await rl.question('Enviar para o bot? A sessão fica cifrada, vale pelo prazo escolhido e você revoga no painel quando quiser. (s/N) '))) { console.log('Cancelado. Nada foi enviado.'); process.exit(0); }
const r = await fetch(`${server.replace(/\/$/, '')}/api/browser/session/upload`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code, state: filtered }) });
console.log(r.ok ? '✔ Sessão guardada: ' + (await r.text()) : '✖ ' + r.status + ' ' + (await r.text()));
rl.close();
