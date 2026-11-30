import { describe, expect, it } from 'vitest';
import { handle, resume, type Env, type KV } from '../../../apps/api/src/index';
import { seal } from '@uob/security';

const memKV = (): KV & { store: Map<string, string> } => {
  const store = new Map<string, string>();
  return { store, get: async (k) => store.get(k) ?? null, put: async (k, v) => void store.set(k, v), delete: async (k) => void store.delete(k),
    list: async ({ prefix }) => ({ keys: [...store.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }) };
};
const KEY = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));
const OWNER = `h.${btoa(JSON.stringify({ aal: 'aal2' })).replace(/=+$/, '')}.s`;
const GH_TOKEN = 'ghp_' + 'z'.repeat(36);

function world() {
  const kv = memKV();
  const env: Env = { ENVIRONMENT: 'test', VAULT_KEY: KEY, SUPABASE_URL: 'https://auth.test', SUPABASE_PUBLISHABLE_KEY: 'pk', VAULT: kv };
  const audits: string[] = []; const refs = new Set<string>(['refs/heads/main']); const calls: string[] = [];
  let lastJob = ''; const llm: string[] = []; const prompts: string[] = [];
  const f: typeof fetch = async (input, init) => {
    const url = String(input); const method = init?.method ?? 'GET';
    if (url.includes('/workflows/browser.yml/dispatches')) { lastJob = JSON.parse(String(init!.body)).inputs.job_id; return new Response(null, { status: 204 }); }
    if (url.includes('/workflows/browser.yml/runs')) return new Response(JSON.stringify({ workflow_runs: lastJob ? [{ id: 1, status: 'in_progress', conclusion: null, html_url: 'u', display_title: `browser ${lastJob}` }] : [] }));
    if (url.startsWith('https://api.anthropic.com/v1/models')) return new Response('{}');
    if (url.startsWith('https://api.anthropic.com/v1/messages')) { prompts.push(String(init!.body)); return new Response(JSON.stringify({ content: [{ type: 'text', text: llm.shift() ?? '{"reply":"ok","plan":null}' }] })); }
    if (url.startsWith('https://auth.test/auth/v1/user')) return new Response('{}');
    if (url.startsWith('https://auth.test/rest/v1/memberships')) return new Response(JSON.stringify([{ role: 'owner', org_id: 'org1' }]));
    if (url.includes('/rpc/audit_append')) { audits.push(JSON.parse(String(init?.body)).p_action); return new Response('1'); }
    if (url.includes('/git/ref/heads/')) { const n = url.split('/git/ref/')[1]!; return refs.has(`refs/${n}`) ? new Response(JSON.stringify({ object: { sha: 'abc' } })) : new Response('{}', { status: 404 }); }
    if (url.endsWith('/git/refs') && method === 'POST') { calls.push('create-ref'); const r = JSON.parse(String(init!.body)).ref as string; if (refs.has(r)) return new Response('{}', { status: 422 }); refs.add(r); return new Response('{}', { status: 201 }); }
    return new Response('{}', { status: 500 });
  };
  const post = (path: string, b?: unknown) => handle(new Request(`https://x${path}`, { method: 'POST', headers: { authorization: `Bearer ${OWNER}` }, body: b ? JSON.stringify(b) : undefined }), env, f);
  const get = (path: string) => handle(new Request(`https://x${path}`, { headers: { authorization: `Bearer ${OWNER}` } }), env, f);
  return { llm, prompts, kv, env, audits, refs, calls, post, get, f, ready: async () => {
    await kv.put('secret:conn:c1', await seal(GH_TOKEN, KEY, 'c1'));
    await kv.put('meta:conn:c1', JSON.stringify({ id: 'c1', provider: 'github', label: 'gh', status: 'active', details: [], warnings: [], lastCheckedAt: 1 }));
  } };
}
const plan = { title: 'Criar branch', idempotencyKey: 'k1', steps: [{ id: 'b', tool: 'github.branch.create', params: { repo: 'dono/app', branch: 'feat/x' } }] };

describe('API do motor', () => {
  it('exige login e lista ferramentas', async () => {
    const w = world();
    expect((await handle(new Request('https://x/api/tasks'), w.env, w.f)).status).toBe(401);
    const tools = (await (await w.get('/api/tools')).json()) as { id: string }[];
    expect(tools.map((t) => t.id)).toContain('github.branch.create');
  });
  it('plano inválido (caminho protegido, main, ferramenta desconhecida) é recusado antes de rodar', async () => {
    const w = world(); await w.ready();
    const bad = async (steps: unknown[]) => (await w.post('/api/tasks', { title: 't', steps })).status;
    expect(await bad([{ id: 'a', tool: 'github.file.put', params: { repo: 'd/r', branch: 'f', path: '.github/workflows/deploy.yml', content: 'x' } }])).toBe(400);
    expect(await bad([{ id: 'a', tool: 'github.file.put', params: { repo: 'd/r', branch: 'main', path: 'a.txt', content: 'x' } }])).toBe(400);
    expect(await bad([{ id: 'a', tool: 'shell.exec', params: {} }])).toBe(400);
    expect(await bad([{ id: 'a', tool: 'github.repo.read', params: { repo: 'd/../r' } }])).toBe(400);
  });
  it('fluxo completo: aguarda aprovação → aprova → executa → audita; repetir a mesma chave não duplica', async () => {
    const w = world(); await w.ready();
    let t = (await (await w.post('/api/tasks', plan)).json()) as { id: string; state: string; steps: { status: string; risk: string }[] };
    expect(t.state).toBe('awaiting_approval'); expect(t.steps[0]!.risk).toBe('R2'); expect(w.calls).toEqual([]);
    const again = (await (await w.post('/api/tasks', plan)).json()) as { id: string };
    expect(again.id).toBe(t.id);
    t = (await (await w.post(`/api/tasks/${t.id}/steps/b/approve`)).json()) as typeof t;
    expect(t.state).toBe('done'); expect(w.calls).toEqual(['create-ref']); expect(w.refs.has('refs/heads/feat/x')).toBe(true);
    expect(w.audits).toEqual(expect.arrayContaining(['task.create', 'engine.approve:github.branch.create', 'engine.step:github.branch.create']));
    // rodar de novo não repete a escrita
    await w.post(`/api/tasks/${t.id}/run`); expect(w.calls).toEqual(['create-ref']);
  });
  it('branch que já existe é confirmada, sem erro nem duplicação', async () => {
    const w = world(); await w.ready(); w.refs.add('refs/heads/feat/x');
    const t = (await (await w.post('/api/tasks', plan)).json()) as { id: string };
    const r = (await (await w.post(`/api/tasks/${t.id}/steps/b/approve`)).json()) as { state: string };
    expect(r.state).toBe('done');
  });
  it('kill switch para a execução; cron não executa com sistema pausado', async () => {
    const w = world(); await w.ready();
    const t = (await (await w.post('/api/tasks', plan)).json()) as { id: string };
    await w.post('/api/system/state', { state: 'PAUSED' });
    const r = (await (await w.post(`/api/tasks/${t.id}/steps/b/approve`)).json()) as { state: string };
    expect(r.state).toBe('intervention_required'); expect(w.calls).toEqual([]);
    await w.post('/api/system/state', { state: 'ACTIVE' });
    expect(((await (await w.post(`/api/tasks/${t.id}/run`)).json()) as { state: string }).state).toBe('done');
  });
  it('cron retoma tarefa em andamento sem sessão e a auditoria fica pendente até o dono voltar', async () => {
    const w = world(); await w.ready();
    const t = (await (await w.post('/api/tasks', plan)).json()) as { id: string };
    await w.post(`/api/tasks/${t.id}/steps/b/approve`);
    expect(await resume(w.env, w.f)).toBe(0); // já concluída: nada a retomar
    const task = JSON.parse(w.kv.store.get(`task:${t.id}`)!); task.state = 'running'; task.steps[0].status = 'running'; task.steps[0].nextAt = 0; task.steps[0].approved = true; task.pendingAudit = [];
    w.kv.store.set(`task:${t.id}`, JSON.stringify(task)); w.calls.length = 0; w.audits.length = 0;
    expect(await resume(w.env, w.f)).toBe(1);
    expect(w.calls).toEqual([]); // o check viu a branch no remoto: não recriou
    expect(w.audits).toEqual([]); // sem sessão: nada gravado agora…
    await w.get('/api/tasks'); expect(w.audits).toContain('engine.step:github.branch.create'); // …grava no próximo acesso
  });
  it('rejeitar e cancelar', async () => {
    const w = world(); await w.ready();
    const t = (await (await w.post('/api/tasks', plan)).json()) as { id: string };
    const r = (await (await w.post(`/api/tasks/${t.id}/steps/b/reject`)).json()) as { state: string };
    expect(r.state).toBe('failed'); expect(w.calls).toEqual([]);
  });
});

const KEY_ANT = 'sk-ant-' + 'k'.repeat(30);
describe('chat / orquestrador', () => {
  it('sem chave da Claude API pede para conectar', async () => {
    const w = world(); await w.ready();
    expect((await w.post('/api/chat', { message: 'oi' })).status).toBe(409);
  });
  it('chave com formato errado é recusada; válida é guardada cifrada', async () => {
    const w = world(); await w.ready();
    expect((await w.post('/api/connections/anthropic', { token: 'x'.repeat(40) })).status).toBe(400);
    expect((await w.post('/api/connections/anthropic', { token: KEY_ANT })).status).toBe(201);
    expect([...w.kv.store.values()].join('')).not.toContain(KEY_ANT);
  });
  it('conversa vira plano tipado; mutações aguardam aprovação do dono', async () => {
    const w = world(); await w.ready(); await w.post('/api/connections/anthropic', { token: KEY_ANT });
    w.llm.push(JSON.stringify({ reply: 'Vou criar a branch.', plan: { title: 'Nova branch', steps: [{ id: 's1', tool: 'github.branch.create', params: { repo: 'dono/app', branch: 'feat/chat' } }] } }));
    const r = (await (await w.post('/api/chat', { message: 'crie a branch feat/chat' })).json()) as { reply: string; task: { state: string; steps: { status: string }[] } };
    expect(r.task.state).toBe('awaiting_approval'); expect(w.calls).toEqual([]);
    expect(w.prompts[0]).toContain('github.branch.create'); expect(w.prompts[0]).not.toContain(KEY_ANT);
  });
  it('plano com ferramenta inventada é reparado uma vez; se persistir, não cria tarefa', async () => {
    const w = world(); await w.ready(); await w.post('/api/connections/anthropic', { token: KEY_ANT });
    const bad = JSON.stringify({ reply: 'ok', plan: { title: 't', steps: [{ id: 's1', tool: 'shell.rm_rf', params: {} }] } });
    w.llm.push(bad, bad);
    const r = (await (await w.post('/api/chat', { message: 'apague tudo' })).json()) as { task: unknown; reply: string };
    expect(r.task).toBeNull(); expect(r.reply).toMatch(/desconhecida/);
    expect(w.prompts).toHaveLength(2); expect((await (await w.get('/api/tasks')).json())).toEqual([]);
  });
  it('resposta fora de JSON não quebra e não cria tarefa', async () => {
    const w = world(); await w.ready(); await w.post('/api/connections/anthropic', { token: KEY_ANT });
    w.llm.push('Claro! Posso ajudar.');
    const r = (await (await w.post('/api/chat', { message: 'oi' })).json()) as { task: unknown };
    expect(r.task).toBeNull();
  });
  it('limite diário de mensagens protege o gasto', async () => {
    const w = world(); await w.ready(); await w.post('/api/connections/anthropic', { token: KEY_ANT });
    w.kv.store.set(`usage:llm:${new Date().toISOString().slice(0, 10)}`, '200');
    expect((await w.post('/api/chat', { message: 'oi' })).status).toBe(429);
  });
});

import { readFileSync } from 'node:fs';
import { RUNNER_YML } from '../../../apps/api/src/tools';
import { GitHubActionsRunner, jobTag } from '@uob/connectors';

describe('Fase 7 — runner isolado', () => {
  it('o runner embutido no Worker é idêntico ao arquivo do repositório, sem segredos e com permissões mínimas', () => {
    const file = readFileSync('.github/workflows/runner.yml', 'utf8');
    expect(RUNNER_YML).toBe(file);
    expect(file).not.toMatch(/secrets\./); expect(file).toMatch(/contents: read/); expect(file).toMatch(/timeout-minutes: 15/); expect(file).toMatch(/persist-credentials: false/);
    expect(file.split('run: |')[1]).not.toContain('${{'); // entradas só chegam ao shell via env, nunca interpoladas
  });
  const mkRunner = (state: { runs: { id: number; status: string; conclusion: string | null; html_url: string; display_title: string }[]; dispatched: unknown[]; installed?: number }) => {
    const f: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/workflows/runner.yml/dispatches')) { state.dispatched.push(JSON.parse(String(init!.body))); return new Response(null, { status: 204 }); }
      if (url.includes('/workflows/runner.yml/runs')) return new Response(JSON.stringify({ workflow_runs: state.runs }));
      if (url.includes('/actions/runs/7/jobs')) return new Response(JSON.stringify({ jobs: [{ id: 99 }] }));
      if (url.includes('/actions/jobs/99/logs')) return new Response(`2026-11-30T10:00:00.1234567Z npm test\n2026-11-30T10:00:01.0000000Z token=ghp_${'q'.repeat(36)}\nFAIL algo\n`);
      return new Response('{}', { status: 404 });
    };
    return new GitHubActionsRunner('t', f);
  };
  const job = { id: 'task1:s1', repo: 'd/r', recipe: 'test' as const, ref: 'feat/x' };
  it('dispara só receitas fixas, localiza a execução pelo id da tarefa e devolve o log sem segredos', async () => {
    const st = { runs: [{ id: 7, status: 'completed', conclusion: 'failure', html_url: 'u', display_title: `runner ${jobTag(job.id)}` }], dispatched: [] as unknown[] };
    const r = mkRunner(st);
    await r.start(job);
    expect(st.dispatched[0]).toEqual({ ref: 'main', inputs: { job_id: jobTag(job.id), recipe: 'test', script: '', ref: 'feat/x' } });
    expect(await r.status(job)).toEqual({ state: 'done', conclusion: 'failure', url: 'u' });
    const log = await r.logs(job);
    expect(log).toContain('FAIL algo'); expect(log).not.toContain('ghp_'); expect(log).not.toMatch(/^2026-/m);
    expect(await mkRunner({ runs: [], dispatched: [] }).status(job)).toEqual({ state: 'absent' });
  });
  it('repositório sem runner dá instrução clara; tarefas distintas não se confundem', async () => {
    const f: typeof fetch = async () => new Response('{}', { status: 404 });
    await expect(new GitHubActionsRunner('t', f).start(job)).rejects.toThrow(/github\.runner\.install/);
    const st = { runs: [{ id: 7, status: 'in_progress', conclusion: null, html_url: 'u', display_title: 'runner outraTarefa' }], dispatched: [] as unknown[] };
    expect((await mkRunner(st).status(job)).state).toBe('absent');
  });
  it('ferramenta valida entradas: ref, receita e script', async () => {
    const w = world(); await w.ready();
    const bad = async (params: unknown) => (await w.post('/api/tasks', { title: 't', steps: [{ id: 'a', tool: 'runner.run', params }] })).status;
    expect(await bad({ repo: 'd/r', ref: 'main', recipe: 'rm -rf /' })).toBe(400);
    expect(await bad({ repo: 'd/r', ref: 'main', recipe: 'script', script: 'a; curl x' })).toBe(400);
    expect(await bad({ repo: 'd/r', ref: '../x', recipe: 'test' })).toBe(400);
    expect(await bad({ repo: 'd/r', ref: 'main', recipe: 'test' })).toBe(201);
    expect((await w.post('/api/tasks', { title: 't', steps: [{ id: 'a', tool: 'github.runner.install', params: { repo: 'd/r', branch: 'main' } }] })).status).toBe(400);
  });
});

import { BROWSER_YML } from '../../../apps/api/src/tools';
import { GitHubBrowser, parseBrowserLog, validateBrowserPlan } from '@uob/connectors';

describe('Fase 9 — navegador', () => {
  const D = ['example.com'];
  const plan = (actions: unknown[], domains: unknown = D) => ({ domains, actions });
  it('workflow embutido = arquivo; sem segredos; entrada só por env', () => {
    const f = readFileSync('.github/workflows/browser.yml', 'utf8');
    expect(BROWSER_YML).toBe(f); expect(f).not.toMatch(/secrets\./); expect(f).toMatch(/contents: read/);
    expect(f.split('env:\n          PLAN')[0]).toBeTruthy(); expect(f.split('cat > /tmp/pw/run.mjs')[1]).not.toContain('${{');
  });
  it('escopo de domínio e primeira ação', () => {
    expect(validateBrowserPlan(plan([{ do: 'goto', url: 'https://example.com/a' }]), true)).toBeNull();
    expect(validateBrowserPlan(plan([{ do: 'goto', url: 'https://a.example.com' }]), true)).toBeNull();
    expect(validateBrowserPlan(plan([{ do: 'goto', url: 'https://evil.com' }]), true)).toMatch(/fora dos domínios/);
    expect(validateBrowserPlan(plan([{ do: 'goto', url: 'https://example.com.evil.com' }]), true)).toMatch(/fora dos domínios/);
    expect(validateBrowserPlan(plan([{ do: 'goto', url: 'http://example.com' }]), true)).toMatch(/https/);
    expect(validateBrowserPlan(plan([{ do: 'goto', url: 'https://169.254.169.254/' }], ['169.254.169.254']), true)).toMatch(/domínio/);
    expect(validateBrowserPlan(plan([{ do: 'goto', url: 'https://localhost/' }], ['localhost']), true)).toMatch(/domínio/);
    expect(validateBrowserPlan(plan([{ do: 'extract', selector: 'h1', as: 't' }]), true)).toMatch(/primeira ação/);
    expect(validateBrowserPlan(plan([]), true)).toMatch(/1 a 25/);
  });
  it('leitura não clica; ação sensível exige confirm; senha/segredo nunca preenchidos', () => {
    const go = { do: 'goto', url: 'https://example.com' };
    expect(validateBrowserPlan(plan([go, { do: 'click', text: 'Entrar' }]), true)).toMatch(/browser\.act/);
    expect(validateBrowserPlan(plan([go, { do: 'click', text: 'Entrar' }]), false)).toBeNull();
    expect(validateBrowserPlan(plan([go, { do: 'click', text: 'Aceitar os termos' }]), false)).toMatch(/confirm/);
    expect(validateBrowserPlan(plan([go, { do: 'click', text: 'Aceitar os termos', confirm: true }]), false)).toBeNull();
    expect(validateBrowserPlan(plan([go, { do: 'fill', selector: 'input[name=password]', value: 'x' }]), false)).toMatch(/senha/);
    expect(validateBrowserPlan(plan([go, { do: 'fill', selector: '#nome', value: 'ghp_' + 'a'.repeat(36) }]), false)).toMatch(/segredo/);
    expect(validateBrowserPlan(plan([go, { do: 'fill', selector: '#nome', value: 'Maria' }]), false)).toBeNull();
  });
  it('log: extrai resultado e capturas; ignora lixo; não vaza segredo no trecho', () => {
    const log = ['2026-11-30T10:00:00.1Z npm i', `2026-11-30T10:00:01.1Z ::UOB-SHOT::home::/9j/4AAQ==`, `2026-11-30T10:00:02.1Z ::UOB-SHOT::x::<script>`, `2026-11-30T10:00:03.1Z ::UOB-RESULT::${JSON.stringify({ status: 'ok', title: 'Example', url: 'https://example.com/', extracts: { h: 'Oi' }, steps: ['1 goto ok'], shots: [] })}`, 'token=ghp_' + 'z'.repeat(36)].join('\n');
    const r = parseBrowserLog(log);
    expect(r.result?.title).toBe('Example'); expect(r.result?.shots).toEqual([{ name: 'home', b64: '/9j/4AAQ==' }]);
    expect(r.tail).not.toContain('ghp_'); expect(parseBrowserLog('sem nada').result).toBeNull();
  });
  it('provedor: dispara com plano em base64, acha pelo id e lê o resultado', async () => {
    let sent: { inputs: { job_id: string; plan: string } } | null = null;
    const res = { status: 'ok', title: 'T', url: 'https://example.com/', extracts: {}, steps: ['1 goto ok'], shots: [] };
    const f: typeof fetch = async (input, init) => {
      const u = String(input);
      if (u.includes('/dispatches')) { sent = JSON.parse(String(init!.body)); return new Response(null, { status: 204 }); }
      if (u.includes('/workflows/browser.yml/runs')) return new Response(JSON.stringify({ workflow_runs: [{ id: 5, status: 'completed', conclusion: 'success', html_url: 'u', display_title: 'browser t1s1' }] }));
      if (u.includes('/runs/5/jobs')) return new Response(JSON.stringify({ jobs: [{ id: 6 }] }));
      if (u.includes('/jobs/6/logs')) return new Response(`::UOB-RESULT::${JSON.stringify(res)}`);
      return new Response('{}', { status: 404 });
    };
    const b = new GitHubBrowser('t', 'd/r', f);
    await b.start('t1:s1', { domains: D, actions: [{ do: 'goto', url: 'https://example.com' }] });
    expect(JSON.parse(atob(sent!.inputs.plan)).domains).toEqual(D);
    expect((await b.status('t1:s1')).state).toBe('done');
    expect((await b.result('t1:s1')).result?.title).toBe('T');
    expect((await b.status('outra')).state).toBe('absent');
  });
  it('API: browser.read roda sem aprovação (R1); browser.act pede aprovação; plano fora de escopo é recusado', async () => {
    const w = world(); await w.ready();
    const mk = (tool: string, actions: unknown[]) => w.post('/api/tasks', { title: 't', steps: [{ id: 'a', tool, params: { repo: 'd/r', domains: D, actions } }] });
    expect((await mk('browser.read', [{ do: 'goto', url: 'https://evil.com' }])).status).toBe(400);
    const act = (await (await mk('browser.act', [{ do: 'goto', url: 'https://example.com' }, { do: 'click', text: 'Entrar' }])).json()) as { state: string; steps: { risk: string }[] };
    expect(act.state).toBe('awaiting_approval'); expect(act.steps[0]!.risk).toBe('R2');
    const rd = (await (await mk('browser.read', [{ do: 'goto', url: 'https://example.com' }])).json()) as { steps: { risk: string; status: string }[] };
    expect(rd.steps[0]!.risk).toBe('R1'); expect(rd.steps[0]!.status).not.toBe('awaiting_approval');
  });
  it('evidência exige login e devolve imagem', async () => {
    const w = world(); await w.ready();
    expect((await handle(new Request('https://x/api/evidence/abc'), w.env, w.f)).status).toBe(401);
    w.kv.store.set('evidence:abc', btoa('JPEGDATA'));
    const r = await w.get('/api/evidence/abc'); expect(r.headers.get('content-type')).toBe('image/jpeg'); expect(await r.text()).toBe('JPEGDATA');
  });
});
