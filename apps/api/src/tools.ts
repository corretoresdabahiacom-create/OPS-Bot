import { BROWSER_SOURCE, RUNNER_SOURCE } from './runner-yml';
import type { Registry, Tool } from '@uob/engine';
import { validateLeaJob, type LeaJob } from '@uob/security';
import { BROWSER_FILE, GitHubBrowser, describePlan, validateBrowserPlan, type BrowserPlan, GitHubActionsRunner, RECIPES, RUNNER_FILE, type Recipe, MIGRATIONS, SupabaseManagement, apply, latestRun, dispatchWorkflow, migrationStatus, workersUrl } from '@uob/connectors';

/** Portas para credenciais: o motor nunca vê tokens; cada ferramenta pede só o que precisa, decifrado em memória. */
export interface Ports {
  fetcher: typeof fetch;
  github(): Promise<string>;
  supabase(projectRef: string): Promise<SupabaseManagement>;
  cloudflare(): Promise<{ token: string; account: string }>;
  evidence(key: string, b64: string): Promise<void>;
  /** LEA (agente local no Windows): fila de jobs por dispositivo. */
  lea: { enqueue(device: string | undefined, key: string, job: LeaJob, want: string[]): Promise<{ id: string; device: string }>; job(key: string): Promise<{ status: string; exit?: number; out?: string; createdAt: number; startedAt?: number } | null> };
  /** Sessão de navegador autorizada pelo dono: ticket de uso único (5 min) para o runner buscar o estado. */
  browserTicket(sessionId: string, domains: string[]): Promise<{ ticket: string; server: string; label: string }>;
}
const REPO = /^[\w.-]+\/[\w.-]+$/, BRANCH = /^[\w][\w./-]{0,100}$/, REF = /^[a-z0-9]{20}$/;
const badRepo = (p: Record<string, unknown>) => (REPO.test(String(p.repo ?? '')) && !String(p.repo).split('/').some((x) => x === '.' || x === '..') ? null : 'repo inválido (dono/nome)');
const badBranch = (b: unknown) => (BRANCH.test(String(b ?? '')) && !String(b).includes('..') && !String(b).endsWith('/') ? null : 'branch inválida');
/** Arquivos que dariam ao bot poder de alterar a própria pipeline/credenciais: proibidos nesta ferramenta. */
const PROTECTED = [/^\.github\//i, /^wrangler\.toml$/i, /(^|\/)\.env/i, /^scripts\//i, /(^|\/)package\.json$/i];
/** No repositório do PRÓPRIO bot, os componentes soberanos nunca são editáveis por agentes (segurança, motor, API, migrations, Constituição). */
const SELF_PROTECTED = [/^packages\/(security|engine)\//i, /^apps\/api\//i, /^migrations\//i, /^docs\/(UNIVERSAL_OPS_CONSTITUTION|CONSTITUTION|SECURITY)/i, /^(package-lock\.json|tsconfig\.json|iniciar\.bat)$/i];
export const isSelf = (repo: unknown, self?: string) => Boolean(self) && String(repo ?? '').toLowerCase() === self!.toLowerCase();
const badPath = (p: unknown, repo?: unknown, self?: string) => {
  const s = String(p ?? '');
  if (!s || s.length > 200 || /[%\\\u0000-\u001f]/.test(s) || s.startsWith('/') || s.split('/').some((x) => x === '..' || x === '.' || x === '')) return 'caminho inválido';
  if (PROTECTED.some((r) => r.test(s))) return 'caminho protegido: pipeline, scripts, .env, package.json e wrangler.toml exigem alteração manual';
  return isSelf(repo, self) && SELF_PROTECTED.some((r) => r.test(s)) ? 'componente soberano do próprio bot: só o proprietário altera, manualmente' : null;
};
const first = (...e: (string | null)[]) => e.find(Boolean) ?? null;
const b64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));
const unb64 = (s: string) => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, '')), (c) => c.charCodeAt(0)));

const jobOf = (p: Record<string, unknown>, key: string) => ({ id: key, repo: String(p.repo), recipe: p.recipe as Recipe, script: p.script ? String(p.script) : undefined, ref: String(p.ref) });
export const RUNNER_YML = RUNNER_SOURCE;
export const BROWSER_YML = BROWSER_SOURCE;
const WORKFLOWS: [string, string][] = [[RUNNER_FILE, RUNNER_YML], [BROWSER_FILE, BROWSER_YML]];

export function buildTools(ports: Ports, selfRepo?: string): Registry {
  const gh = async (path: string, init: RequestInit = {}) => {
    const token = await ports.github();
    return ports.fetcher(`https://api.github.com${path}`, { ...init, headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'content-type': 'application/json', 'user-agent': 'uob' } });
  };
  const ok = async (r: Response, what: string) => { if (!r.ok) throw new Error(`GitHub ${r.status} ao ${what}: ${(await r.text()).slice(0, 160)}`); return r; };
  const T = (t: Tool): [string, Tool] => [t.id, t];

  const branchExists = async (repo: string, branch: string) => (await gh(`/repos/${repo}/git/ref/heads/${branch}`)).ok;
  const fileText = async (repo: string, path: string, ref: string): Promise<{ sha: string; text: string } | null> => {
    const r = await gh(`/repos/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`);
    if (r.status === 404) return null;
    await ok(r, 'ler arquivo');
    const j = (await r.json()) as { sha: string; content: string };
    return { sha: j.sha, text: unb64(j.content) };
  };
  const findPr = async (repo: string, head: string) => {
    const r = await ok(await gh(`/repos/${repo}/pulls?state=open&head=${encodeURIComponent(`${repo.split('/')[0]}:${head}`)}`), 'listar PRs');
    return ((await r.json()) as { number: number; html_url: string }[])[0] ?? null;
  };

  return Object.fromEntries([
    T({ id: 'github.repo.read', label: 'Ler repositório', kind: 'read', provider: 'github', environment: 'development', params: 'repo',
      validate: badRepo, resource: (p) => String(p.repo),
      run: async (p) => { const j = (await (await ok(await gh(`/repos/${p.repo}`), 'ler repositório')).json()) as { default_branch: string; private: boolean }; return { defaultBranch: j.default_branch, private: j.private }; },
      verify: async (_p, r) => Boolean((r as { defaultBranch?: string }).defaultBranch) }),

    T({ id: 'github.branch.create', label: 'Criar branch', kind: 'branch.create', provider: 'github', environment: 'development', params: 'repo, branch, from?',
      validate: (p) => first(badRepo(p), badBranch(p.branch), p.from ? badBranch(p.from) : null), resource: (p) => `${p.repo}#${p.branch}`,
      run: async (p) => {
        const base = String(p.from ?? 'main');
        const src = (await (await ok(await gh(`/repos/${p.repo}/git/ref/heads/${base}`), `ler a branch ${base}`)).json()) as { object: { sha: string } };
        const r = await gh(`/repos/${p.repo}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${p.branch}`, sha: src.object.sha }) });
        if (r.status !== 422) await ok(r, 'criar branch'); // 422 = já existe: idempotente
        return { branch: p.branch, from: base, sha: src.object.sha };
      },
      check: async (p) => ((await branchExists(String(p.repo), String(p.branch))) ? { state: 'done', result: { branch: p.branch, existed: true } } : { state: 'absent' }),
      verify: async (p) => branchExists(String(p.repo), String(p.branch)) }),

    T({ id: 'github.file.put', label: 'Gravar arquivo em branch', kind: 'code.change', provider: 'github', environment: 'development', params: 'repo, branch, path, content, message?',
      validate: (p) => first(badRepo(p), badBranch(p.branch), badPath(p.path, p.repo, selfRepo), typeof p.content === 'string' && p.content.length <= 200_000 ? null : 'content inválido (texto até 200 KB)', ['main', 'master'].includes(String(p.branch)) ? 'não grave direto em main: use uma branch e abra um PR' : null),
      resource: (p) => `${p.repo}#${p.branch}:${p.path}`,
      run: async (p) => {
        const cur = await fileText(String(p.repo), String(p.path), String(p.branch));
        if (cur?.text === p.content) return { path: p.path, unchanged: true };
        const r = await ok(await gh(`/repos/${p.repo}/contents/${p.path}`, { method: 'PUT', body: JSON.stringify({ message: String(p.message ?? `chore: atualiza ${p.path} (OPS Bot)`).slice(0, 200), content: b64(String(p.content)), branch: p.branch, ...(cur ? { sha: cur.sha } : {}) }) }), 'gravar arquivo');
        return { path: p.path, commit: ((await r.json()) as { commit: { sha: string } }).commit.sha };
      },
      check: async (p) => ((await fileText(String(p.repo), String(p.path), String(p.branch)))?.text === p.content ? { state: 'done', result: { path: p.path, confirmed: true } } : { state: 'absent' }),
      verify: async (p) => (await fileText(String(p.repo), String(p.path), String(p.branch)))?.text === p.content }),

    T({ id: 'github.pr.open', label: 'Abrir Pull Request', kind: 'code.change', provider: 'github', environment: 'development', params: 'repo, head, base?, title, body?',
      validate: (p) => first(badRepo(p), badBranch(p.head), p.base ? badBranch(p.base) : null, String(p.title ?? '').trim() ? null : 'title obrigatório'), resource: (p) => `${p.repo}: ${p.head} → ${p.base ?? 'main'}`,
      run: async (p) => {
        const r = await gh(`/repos/${p.repo}/pulls`, { method: 'POST', body: JSON.stringify({ title: String(p.title).slice(0, 200), head: p.head, base: p.base ?? 'main', body: String(p.body ?? '').slice(0, 4000) }) });
        if (r.status === 422) { const ex = await findPr(String(p.repo), String(p.head)); if (ex) return { number: ex.number, url: ex.html_url, existed: true }; }
        await ok(r, 'abrir PR'); const j = (await r.json()) as { number: number; html_url: string };
        return { number: j.number, url: j.html_url };
      },
      check: async (p) => { const e = await findPr(String(p.repo), String(p.head)); return e ? { state: 'done', result: { number: e.number, url: e.html_url } } : { state: 'absent' }; },
      verify: async (_p, r) => Number((r as { number?: number }).number) > 0 }),

    T({ id: 'github.deploy', label: 'Publicar (deploy)', kind: 'deploy', provider: 'github', environment: 'production', params: 'repo', maxWaitMs: 12 * 60_000,
      validate: badRepo, resource: (p) => `${p.repo} → cloudflare (deploy.yml)`,
      run: async (p, s) => { const token = await ports.github(); await dispatchWorkflow(token, String(p.repo), 'deploy.yml', 'main', ports.fetcher); return { dispatchedAt: s.startedAt }; },
      check: async (p, s) => {
        const run = await latestRun(await ports.github(), String(p.repo), 'deploy.yml', s.startedAt, ports.fetcher);
        if (run.status === 'none') return { state: 'absent' };
        if (run.status !== 'completed') return { state: 'pending' };
        if (run.conclusion !== 'success') throw new Error(`O deploy terminou com "${run.conclusion}": ${run.url}`);
        return { state: 'done', result: { conclusion: run.conclusion, run: run.url } };
      },
      verify: async (_p, r) => (r as { conclusion?: string }).conclusion === 'success' }),

    T({ id: 'runner.run', label: 'Rodar testes/build em runner isolado', kind: 'test.run', provider: 'github', environment: 'development', params: `repo, ref (branch), recipe (${RECIPES.join('|')}), script? (se recipe=script)`, maxWaitMs: 17 * 60_000, timeoutMs: 40_000,
      validate: (p) => first(badRepo(p), badBranch(p.ref), RECIPES.includes(p.recipe as Recipe) ? null : `recipe inválida (${RECIPES.join(', ')})`, p.recipe === 'script' && !/^[\w:-]{1,40}$/.test(String(p.script ?? '')) ? 'script inválido' : null),
      resource: (p) => `${p.repo}@${p.ref}: ${p.recipe}${p.recipe === 'script' ? ` ${p.script}` : ''}`,
      run: async (p, s) => {
        const rn = new GitHubActionsRunner(await ports.github(), ports.fetcher); const job = jobOf(p, s.key);
        await rn.start(job);
        for (let i = 0; i < 4; i++) { if ((await rn.status(job)).state !== 'absent') break; await new Promise((r) => setTimeout(r, 1500)); }
        return { started: true };
      },
      check: async (p, s) => {
        const rn = new GitHubActionsRunner(await ports.github(), ports.fetcher); const job = jobOf(p, s.key);
        const st = await rn.status(job);
        if (st.state === 'absent') return Date.now() - s.startedAt < 90_000 ? { state: 'pending' } : { state: 'absent' }; // o run demora a aparecer: não redispara cedo
        if (st.state === 'running') return { state: 'pending' };
        const tail = await rn.logs(job);
        if (st.conclusion !== 'success') throw new Error(`O runner terminou com "${st.conclusion}" (${st.url}). Fim do log:\n${tail.slice(-1200)}`);
        return { state: 'done', result: { conclusion: 'success', run: st.url, logTail: tail.slice(-800) } };
      },
      verify: async (_p, r) => (r as { conclusion?: string }).conclusion === 'success' }),

    T({ id: 'github.runner.install', label: 'Instalar runner e navegador no repositório (em branch)', kind: 'config.prod', provider: 'github', environment: 'production', params: 'repo, branch',
      validate: (p) => first(badRepo(p), badBranch(p.branch), ['main', 'master'].includes(String(p.branch)) ? 'use uma branch e abra PR' : null, isSelf(p.repo, selfRepo) ? 'o runner do próprio bot só o proprietário altera' : null), resource: (p) => `${p.repo}#${p.branch}: .github/workflows/{${WORKFLOWS.map((w) => w[0]).join(',')}}`,
      run: async (p) => {
        for (const [name, yml] of WORKFLOWS) {
          const path = `/repos/${p.repo}/contents/.github/workflows/${name}`;
          const cur = await gh(`${path}?ref=${encodeURIComponent(String(p.branch))}`); const sha = cur.ok ? ((await cur.json()) as { sha: string }).sha : undefined;
          await ok(await gh(path, { method: 'PUT', body: JSON.stringify({ message: `chore: ${name} do OPS Bot`, content: b64(yml), branch: p.branch, ...(sha ? { sha } : {}) }) }), `gravar ${name}`);
        }
        return { installed: WORKFLOWS.map((w) => w[0]) };
      },
      check: async (p) => { for (const [name, yml] of WORKFLOWS) if ((await fileText(String(p.repo), `.github/workflows/${name}`, String(p.branch)))?.text !== yml) return { state: 'absent' }; return { state: 'done', result: { installed: WORKFLOWS.map((w) => w[0]) } }; },
      verify: async (p) => { for (const [name, yml] of WORKFLOWS) if ((await fileText(String(p.repo), `.github/workflows/${name}`, String(p.branch)))?.text !== yml) return false; return true; } }),

    ...(['read', 'act'] as const).map((mode) => T({
      id: `browser.${mode}`, label: mode === 'read' ? 'Navegador: ler páginas (sem cliques)' : 'Navegador: agir em páginas (cliques e formulários)',
      kind: mode === 'read' ? 'analyze' : 'command.exec', provider: 'github', environment: 'development', maxWaitMs: 12 * 60_000, timeoutMs: 40_000,
      params: `repo (onde está o browser.yml), domains[] (domínios autorizados), actions[] — ${mode === 'read' ? 'goto{url}, wait_text{text}, expect_text{text}, extract{selector,as}, screenshot{name}' : 'goto, click{text|selector,confirm?}, fill{selector,value}, press{key}, wait_text, expect_text, extract, screenshot'}`,
      validate: (p) => first(badRepo(p), p.session !== undefined && (mode === 'read' || !/^[\w-]{8,60}$/.test(String(p.session))) ? 'session (login assistido) só vale em browser.act, com id válido' : null, validateBrowserPlan(p as { domains?: unknown; actions?: unknown }, mode === 'read')),
      resource: (p) => `${p.repo}${p.session ? ` [com sessão ${p.session}]` : ''}: ${describePlan(p as unknown as BrowserPlan)}`,
      run: async (p, s) => {
        const br = new GitHubBrowser(await ports.github(), String(p.repo), ports.fetcher);
        let sess: { ticket: string; server: string } | undefined;
        if (p.session) { // login assistido: a sessão só vai para repositório PRIVADO (inputs de workflow são visíveis a quem lê o repositório)
          const info = (await (await ok(await gh(`/repos/${p.repo}`), 'ler repositório')).json()) as { private: boolean };
          if (!info.private) throw new Error('Sessões de login só rodam em repositório privado (o ticket aparece nos inputs do workflow).');
          sess = await ports.browserTicket(String(p.session), p.domains as string[]);
        }
        await br.start(s.key, { domains: p.domains as string[], actions: p.actions as BrowserPlan['actions'] }, sess);
        for (let i = 0; i < 4; i++) { if ((await br.status(s.key)).state !== 'absent') break; await new Promise((r) => setTimeout(r, 1500)); }
        return { started: true };
      },
      check: async (p, s) => {
        const br = new GitHubBrowser(await ports.github(), String(p.repo), ports.fetcher);
        const st = await br.status(s.key);
        if (st.state === 'absent') return Date.now() - s.startedAt < 90_000 ? { state: 'pending' } : { state: 'absent' };
        if (st.state === 'running') return { state: 'pending' };
        const { result, tail } = await br.result(s.key);
        if (!result) throw new Error(`O navegador terminou sem resultado (${st.conclusion}, ${st.url}). Fim do log:\n${tail.slice(-600)}`);
        if (result.status !== 'ok') throw new Error(`${result.status === 'ui_changed' ? 'Interface mudou — reavalie o plano. ' : result.status === 'intervention' ? 'Precisa de você. ' : 'Bloqueado. '}${result.message ?? ''} (${st.url})`);
        const keys: string[] = [];
        for (const [i, sh] of result.shots.entries()) { const k = `${s.key}:${i}`.replace(/[^\w:-]/g, ''); await ports.evidence(k, sh.b64); keys.push(k); }
        return { state: 'done', result: { ok: true, title: result.title, url: result.url, extracts: result.extracts, steps: result.steps.length, shots: keys } };
      },
      verify: async (_p, r) => (r as { ok?: boolean }).ok === true })),

    ...leaTools(ports),

    T({ id: 'supabase.migrations.status', label: 'Ver migrations', kind: 'read', provider: 'supabase', environment: 'production', params: 'projectRef',
      validate: (p) => (REF.test(String(p.projectRef ?? '')) ? null : 'projectRef inválido'), resource: (p) => String(p.projectRef),
      run: async (p) => { const api = await ports.supabase(String(p.projectRef)); return { migrations: await migrationStatus((q) => api.query(String(p.projectRef), q), MIGRATIONS) }; },
      verify: async (_p, r) => Array.isArray((r as { migrations?: unknown[] }).migrations) }),

    T({ id: 'supabase.migrations.apply', label: 'Aplicar migrations', kind: 'migration.apply', provider: 'supabase', environment: 'production', params: 'projectRef',
      validate: (p) => (REF.test(String(p.projectRef ?? '')) ? null : 'projectRef inválido'), resource: (p) => String(p.projectRef),
      run: async (p) => { const api = await ports.supabase(String(p.projectRef)); const res = await apply((q) => api.query(String(p.projectRef), q), MIGRATIONS); return { applied: res.done.map((d) => `${d.name}=${d.action}`) }; },
      check: async (p) => {
        const api = await ports.supabase(String(p.projectRef));
        const st = await migrationStatus((q) => api.query(String(p.projectRef), q), MIGRATIONS);
        return st.every((m) => m.state === 'applied' || m.state === 'adopted') ? { state: 'done', result: { applied: ['já em dia'] } } : { state: 'absent' };
      },
      verify: async (p) => { const api = await ports.supabase(String(p.projectRef)); return (await migrationStatus((q) => api.query(String(p.projectRef), q), MIGRATIONS)).every((m) => m.state === 'applied' || m.state === 'adopted'); } }),

    T({ id: 'cloudflare.url', label: 'Endereço do projeto na Cloudflare', kind: 'read', provider: 'cloudflare', environment: 'production', params: '—',
      validate: () => null, resource: () => 'ops-bot',
      run: async () => { const { token, account } = await ports.cloudflare(); return { url: await workersUrl(token, account, 'ops-bot', ports.fetcher), dashboard: `https://dash.cloudflare.com/${account}/workers/services/view/ops-bot/production` }; },
      verify: async (_p, r) => /^https:\/\//.test(String((r as { url?: string }).url)) }),
  ]) as Registry;
}

/* ───────── LEA: comandos e arquivos no PC do dono (Windows/PowerShell), dentro das pastas e da política autorizadas ───────── */
const LEA_KINDS = ['cmd', 'file.read', 'file.write', 'dir.list'];
export function leaJobOf(p: Record<string, unknown>): LeaJob {
  const cwd = String(p.cwd ?? ''); const k = String(p.kind);
  if (k === 'cmd') return { kind: 'cmd', exe: String(p.exe ?? ''), args: Array.isArray(p.args) ? (p.args as unknown[]).map(String) : [], cwd };
  if (k === 'file.write') return { kind: 'file.write', cwd, path: String(p.path ?? ''), content: String(p.content ?? '') };
  if (k === 'dir.list') return { kind: 'dir.list', cwd, ...(p.path ? { path: String(p.path) } : {}) };
  return { kind: 'file.read', cwd, path: String(p.path ?? '') };
}
function leaTools(ports: Ports): [string, Tool][] {
  const mk = (id: string, label: string, kind: Tool['kind'], want: string[]): [string, Tool] => {
    const t: Tool = {
      id, label, kind, provider: 'local', environment: 'development', maxWaitMs: 16 * 60_000, timeoutMs: 20_000,
      params: `kind (${LEA_KINDS.join('|')}), cwd (pasta do projeto, ex.: C:\\Projetos\\app), cmd: exe+args[] (git, npm, npx --no-install, node, python, dotnet) · file.read/file.write/dir.list: path relativo (+content) · device? (nome do PC)`,
      validate: (p) => {
        if (!LEA_KINDS.includes(String(p.kind))) return 'kind inválido';
        const j = leaJobOf(p); const v = validateLeaJob(j, [j.cwd]);
        if (!v.ok) return v.reasons[0] ?? 'recusado pela política';
        return want.includes(v.cls) ? null : `esta ferramenta aceita ${want.join('/')}; este pedido é "${v.cls}" — use ${v.cls === 'read' ? 'lea.read' : 'lea.run'}`;
      },
      resource: (p) => { const j = leaJobOf(p); return `${p.device ?? 'LEA'}: ${j.kind === 'cmd' ? `${j.exe} ${j.args.join(' ')}` : `${j.kind} ${'path' in j ? j.path ?? '' : ''}`} @ ${j.cwd}`; },
      run: async (p, s) => { await ports.lea.enqueue(p.device ? String(p.device) : undefined, s.key, leaJobOf(p), want); return { queued: true }; },
      check: async (_p, s) => {
        const j = await ports.lea.job(s.key);
        if (!j) return { state: 'absent' };
        if (j.status === 'queued') { if (Date.now() - j.createdAt > 10 * 60_000) throw new Error('O LEA não buscou o pedido em 10 minutos (PC desligado ou .\\lea.ps1 run parado). Reprocesse quando ele estiver ligado.'); return { state: 'pending' }; }
        if (j.status === 'running') return { state: 'pending' };
        if (j.status === 'expired') throw new Error('Pedido expirou sem ser executado.');
        if (j.status === 'failed') throw new Error(`Terminou com código ${j.exit}. Saída:\n${String(j.out ?? '').slice(-1500)}`);
        return { state: 'done', result: { exit: 0, out: String(j.out ?? '').slice(-6000) } };
      },
      verify: async (_p, r) => (r as { exit?: number }).exit === 0,
    };
    return [id, t];
  };
  return [
    mk('lea.read', 'PC local: ler (status/diff/log, ler arquivo, listar pasta)', 'analyze', ['read']),
    mk('lea.run', 'PC local: executar teste/build/instalar ou gravar arquivo (com backup)', 'command.exec', ['exec', 'write']),
  ];
}
