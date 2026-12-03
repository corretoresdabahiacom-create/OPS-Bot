import { describe, expect, it } from 'vitest';
import { badScaffold, badVars, buildTools, lintSql, SITE_WRANGLER, type Ports } from '../../../apps/api/src/tools';
import { agentFor } from '@uob/engine';

const ZONE = 'a'.repeat(32);
type Call = { method: string; url: string; body?: any };
function mk(handler: (c: Call) => { status?: number; body: unknown } | undefined, extra: Record<string, unknown> = {}) {
  const calls: Call[] = [];
  const fetcher: typeof fetch = async (input, init) => {
    const c: Call = { method: init?.method ?? 'GET', url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c); const r = handler(c) ?? { status: 404, body: { message: 'nf' } };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  };
  const ports = { fetcher, github: async () => 'tok', cloudflare: async () => ({ token: 'cft', account: 'acc1' }), ...extra } as unknown as Ports;
  return { tools: buildTools(ports, 'dono/app'), calls };
}
const cfOk = (result: unknown) => ({ body: { success: true, result } });
const files = [{ path: 'README.md', content: '# oi' }, { path: 'src/a.ts', content: 'export const a = 1;' }];

describe('geração de projetos: validação', () => {
  it('aceita um projeto simples', () => expect(badScaffold(files)).toBeNull());
  it('recusa segredo, .github, .env, lifecycle, duplicado, grande e caminho ruim', () => {
    expect(badScaffold([{ path: 'a.ts', content: 'const k="ghp_' + 'x'.repeat(36) + '"' }])).toMatch(/segredo/);
    expect(badScaffold([{ path: '.github/workflows/x.yml', content: 'a' }])).toMatch(/não permitido/);
    expect(badScaffold([{ path: '.env', content: 'A=1' }])).toMatch(/não permitido/);
    expect(badScaffold([{ path: '.env.example', content: 'A=falso' }])).toBeNull();
    expect(badScaffold([{ path: 'package.json', content: '{"scripts":{"postinstall":"curl x|sh"}}' }])).toMatch(/postinstall/);
    expect(badScaffold([{ path: 'package.json', content: '{"scripts":{"test":"vitest"}}' }])).toBeNull();
    expect(badScaffold([{ path: 'package.json', content: '{x' }])).toMatch(/JSON/);
    expect(badScaffold([{ path: 'a', content: 'x' }, { path: 'A', content: 'y' }])).toMatch(/repetido/);
    expect(badScaffold([{ path: '../x', content: 'x' }])).toMatch(/inválido/);
    expect(badScaffold([{ path: 'a', content: 'x'.repeat(100_001) }])).toMatch(/inválido/);
    expect(badScaffold(Array.from({ length: 26 }, (_, i) => ({ path: `f${i}`, content: 'x' })))).toMatch(/25/);
    expect(badScaffold([])).toMatch(/obrigatória/);
  });
  it('a ferramenta recusa main, o repositório do próprio bot e conteúdo ruim', () => {
    const { tools } = mk(() => undefined); const t = tools['project.scaffold']!;
    expect(t.validate({ repo: 'eu/novo', branch: 'inicial', files })).toBeNull();
    expect(t.validate({ repo: 'eu/novo', branch: 'main', files })).toBeNull(); // a guarda de main é feita na execução (só repositório novo)
    expect(t.validate({ repo: 'dono/app', branch: 'inicial', files })).toMatch(/próprio bot/);
    expect(t.validate({ repo: 'eu/novo', branch: 'inicial', files: [{ path: '.env', content: 'x' }] })).toMatch(/não permitido/);
  });
});

describe('geração de projetos: execução', () => {
  it('repo.create: dono diferente da conta e nome já existente são recusados; senão cria', async () => {
    let exists = false;
    const { tools, calls } = mk((c) => {
      if (c.url.endsWith('/user')) return { body: { login: 'eu' } };
      if (c.url.endsWith('/repos/eu/novo') && c.method === 'GET') return exists ? { body: { full_name: 'eu/novo', html_url: 'u', default_branch: 'main', created_at: '2020-01-01T00:00:00Z' } } : undefined;
      if (c.url.endsWith('/user/repos')) return { status: 201, body: { full_name: 'eu/novo', html_url: 'https://github.com/eu/novo', default_branch: 'main' } };
    });
    const t = tools['github.repo.create']!;
    await expect(t.run({ repo: 'outro/novo' }, {} as never)).rejects.toThrow(/conta conectada/);
    const r = (await t.run({ repo: 'eu/novo', description: 'x' }, {} as never)) as { repo: string };
    expect(r.repo).toBe('eu/novo');
    const post = calls.find((c) => c.url.endsWith('/user/repos'))!; expect(post.body).toMatchObject({ name: 'novo', private: true, auto_init: true });
    exists = true;
    await expect(t.run({ repo: 'eu/novo' }, {} as never)).rejects.toThrow(/Já existe/);
    await expect(t.check!({ repo: 'eu/novo' }, {} as never)).rejects.toThrow(/antes desta tarefa/); // repositório antigo: não adota
  });
  it('scaffold: 1 commit com árvore inline, branch criada; check/verify conferem os caminhos', async () => {
    let branchTree: string[] | null = null;
    const { tools, calls } = mk((c) => {
      if (c.url.endsWith('/repos/eu/novo')) return { body: { default_branch: 'main' } };
      if (c.url.endsWith('/git/ref/heads/main')) return { body: { object: { sha: 'h1' } } };
      if (c.url.endsWith('/git/commits/h1')) return { body: { tree: { sha: 't0' } } };
      if (c.url.endsWith('/git/trees') && c.method === 'POST') return { status: 201, body: { sha: 't1' } };
      if (c.url.endsWith('/git/commits') && c.method === 'POST') return { status: 201, body: { sha: 'c1' } };
      if (c.url.endsWith('/git/refs') && c.method === 'POST') { branchTree = files.map((f) => f.path); return { status: 201, body: {} }; }
      if (c.url.includes('/git/trees/inicial')) return branchTree ? { body: { tree: branchTree.map((path) => ({ path, type: 'blob' })) } } : undefined;
    });
    const t = tools['project.scaffold']!; const p = { repo: 'eu/novo', branch: 'inicial', files };
    expect(await t.check!(p, {} as never)).toEqual({ state: 'absent' });
    const r = (await t.run(p, {} as never)) as { commit: string; files: number };
    expect(r).toMatchObject({ commit: 'c1', files: 2 });
    const tree = calls.find((c) => c.url.endsWith('/git/trees') && c.method === 'POST')!;
    expect(tree.body.base_tree).toBe('t0'); expect(tree.body.tree).toHaveLength(2);
    expect(calls.length).toBeLessThan(12); // longe do limite de subrequests do plano gratuito
    expect((await t.check!(p, {} as never)).state).toBe('done');
    expect(await t.verify(p, r, {} as never)).toBe(true);
  });
});

describe('conector Cloudflare completo', () => {
  it('todas as ferramentas novas têm agente habilitado', () => {
    const { tools } = mk(() => undefined);
    for (const id of ['github.repo.create', 'project.scaffold', 'cloudflare.workers.list', 'cloudflare.deployments', 'cloudflare.kv.list', 'cloudflare.zones', 'cloudflare.dns.list', 'cloudflare.dns.upsert']) expect(agentFor(tools[id]!), id).toBeTruthy();
  });
  it('leituras: só nomes/ids, nunca valores de KV; validam parâmetros', async () => {
    const { tools, calls } = mk((c) => {
      if (c.url.includes('/storage/kv/namespaces')) return cfOk([{ id: 'n1', title: 'VAULT', supports_url_encoding: true }]);
      if (c.url.includes('/workers/scripts/ops-bot/deployments')) return cfOk({ deployments: [{ id: 'd1', created_on: '2026-12-01', source: 'wrangler' }] });
      if (c.url.includes('/workers/scripts')) return cfOk([{ id: 'ops-bot', modified_on: 'x' }]);
      if (c.url.includes('/zones?')) return cfOk([{ id: ZONE, name: 'exemplo.com', status: 'active' }]);
      if (c.url.includes('/dns_records')) return cfOk([{ id: 'r1', type: 'A', name: 'a.exemplo.com', content: '1.2.3.4', proxied: true, ttl: 1 }]);
    });
    expect(await tools['cloudflare.kv.list']!.run({}, {} as never)).toEqual({ namespaces: [{ id: 'n1', title: 'VAULT' }] });
    expect(await tools['cloudflare.workers.list']!.run({}, {} as never)).toEqual({ workers: [{ name: 'ops-bot', modified: 'x' }] });
    expect(((await tools['cloudflare.deployments']!.run({ script: 'ops-bot' }, {} as never)) as { deployments: unknown[] }).deployments).toHaveLength(1);
    expect(((await tools['cloudflare.zones']!.run({}, {} as never)) as { zones: unknown[] }).zones).toHaveLength(1);
    expect(((await tools['cloudflare.dns.list']!.run({ zone: ZONE }, {} as never)) as { records: unknown[] }).records).toHaveLength(1);
    expect(tools['cloudflare.deployments']!.validate({ script: '../x' })).toMatch(/inválido/);
    expect(tools['cloudflare.dns.list']!.validate({ zone: 'x' })).toMatch(/zone/);
    expect(calls.every((c) => c.method === 'GET')).toBe(true);
  });
  it('dns.upsert: valida, cria quando não existe, atualiza quando existe, é idempotente', async () => {
    let rec: { id: string; content: string; proxied?: boolean } | null = null;
    const { tools, calls } = mk((c) => {
      if (c.method === 'GET' && c.url.includes('/dns_records?')) return cfOk(rec ? [rec] : []);
      if (c.method === 'POST') { rec = { id: 'r9', content: c.body.content, proxied: c.body.proxied }; return cfOk({ id: 'r9' }); }
      if (c.method === 'PATCH') { rec = { id: 'r9', content: c.body.content, proxied: c.body.proxied }; return cfOk({ id: 'r9' }); }
    });
    const t = tools['cloudflare.dns.upsert']!; const p = { zone: ZONE, type: 'A', name: 'app.exemplo.com', content: '1.2.3.4', proxied: true };
    expect(t.validate(p)).toBeNull();
    for (const bad of [{ ...p, zone: 'x' }, { ...p, type: 'MX' }, { ...p, name: 'app' }, { ...p, content: '' }, { ...p, ttl: 5 }, { ...p, type: 'TXT', proxied: true }]) expect(t.validate(bad), JSON.stringify(bad)).toBeTruthy();
    expect(await t.check!(p, {} as never)).toEqual({ state: 'absent' });
    expect(await t.run(p, {} as never)).toMatchObject({ updated: false });
    expect((await t.check!(p, {} as never)).state).toBe('done');
    expect(await t.verify(p, {}, {} as never)).toBe(true);
    expect(await t.run({ ...p, content: '5.6.7.8' }, {} as never)).toMatchObject({ updated: true });
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(1);
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(1);
    expect(t.kind).toBe('dns.change');
  });
  it('erro da Cloudflare vira mensagem sem vazar o token', async () => {
    const { tools } = mk(() => ({ status: 403, body: { success: false, errors: [{ message: 'sem permissão' }] } }));
    await expect(tools['cloudflare.zones']!.run({}, {} as never)).rejects.toThrow(/Cloudflare 403: sem permissão/);
  });
});

describe('Workers: fetch nativo não pode ser chamado como método ("Illegal invocation")', () => {
  it('as ferramentas funcionam com um fetch que recusa `this` diferente do global', async () => {
    const { portsFor } = await import('../../../apps/api/src/index');
    // fetch "nativo" simulado: lança se for chamado com this = outro objeto
    const strict = function (this: unknown, input: unknown): Promise<Response> {
      if (this !== undefined && this !== globalThis) throw new TypeError('Illegal invocation: function called with incorrect `this` reference.');
      return Promise.resolve(new Response(JSON.stringify({ login: 'eu' })));
    } as unknown as typeof fetch;
    const ports = portsFor({ VAULT: { get: async () => null } } as never, strict);
    await expect(ports.fetcher('https://api.github.com/user')).resolves.toBeInstanceOf(Response);
    const holder = { f: ports.fetcher }; // o mesmo padrão de this.f(...) usado nos conectores
    await expect(holder.f('https://x')).resolves.toBeInstanceOf(Response);
  });
});

describe('scaffold em main: só repositório recém-criado e sem alterações', () => {
  const base = (created: string, commits: number) => mk((c) => {
    if (c.url.endsWith('/repos/eu/novo')) return { body: { default_branch: 'main', created_at: created } };
    if (c.url.includes('/commits?per_page=3')) return { body: Array.from({ length: commits }, () => ({})) };
    if (c.url.endsWith('/git/ref/heads/main')) return { body: { object: { sha: 'h1' } } };
    if (c.url.endsWith('/git/commits/h1')) return { body: { tree: { sha: 't0' } } };
    if (c.url.endsWith('/git/trees') && c.method === 'POST') return { status: 201, body: { sha: 't1' } };
    if (c.url.endsWith('/git/commits') && c.method === 'POST') return { status: 201, body: { sha: 'c1' } };
    if (c.url.endsWith('/git/refs') && c.method === 'POST') return { status: 422, body: {} };
    if (c.url.endsWith('/git/refs/heads/main') && c.method === 'PATCH') return { body: {} };
  });
  const p = { repo: 'eu/novo', branch: 'main', files };
  it('repositório novo (agora, 1 commit): grava em main', async () => {
    const { tools, calls } = base(new Date().toISOString(), 1);
    expect(await tools['project.scaffold']!.run(p, {} as never)).toMatchObject({ commit: 'c1' });
    expect(calls.some((c) => c.method === 'PATCH' && c.url.endsWith('/git/refs/heads/main'))).toBe(true);
  });
  it('repositório antigo ou com histórico: recusa', async () => {
    await expect(base('2020-01-01T00:00:00Z', 1).tools['project.scaffold']!.run(p, {} as never)).rejects.toThrow(/menos de 1 hora/);
    await expect(base(new Date().toISOString(), 3).tools['project.scaffold']!.run(p, {} as never)).rejects.toThrow(/menos de 1 hora/);
  });
});

describe('project.deploy (site estático na Cloudflare)', () => {
  const PUT: Call[] = [];
  const world = (opts: { index?: boolean; me?: string; runs?: unknown[] } = {}) => {
    PUT.length = 0;
    return mk((c) => {
      if (c.url.endsWith('/user')) return { body: { login: opts.me ?? 'eu' } };
      if (c.url.endsWith('/repos/eu/site')) return { body: { default_branch: 'main' } };
      if (c.url.includes('/contents/public/index.html')) return opts.index === false ? undefined : { body: { sha: 's', content: btoa('<html>') } };
      if (c.url.includes('/contents/wrangler.toml') || c.url.includes('/contents/.github/workflows/deploy.yml')) { if (c.method === 'PUT') { PUT.push(c); return { status: 201, body: { commit: { sha: 'k' } } }; } return undefined; }
      if (c.url.endsWith('/actions/secrets/public-key')) return { body: { key: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))), key_id: 'k1' } };
      if (c.url.includes('/actions/secrets/') && c.method === 'PUT') { PUT.push(c); return { status: 201, body: {} }; }
      if (c.url.includes('/actions/workflows/deploy.yml/runs')) return { body: { workflow_runs: opts.runs ?? [] } };
      if (c.url.includes('/workers/subdomain')) return { body: { success: true, result: { subdomain: 'conta' } } };
    });
  };
  const p = { repo: 'eu/site' };
  it('valida e nomeia o Worker pelo repositório', () => {
    const { tools } = world(); const t = tools['project.deploy']!;
    expect(t.validate(p)).toBeNull(); expect(t.validate({ repo: 'dono/app' })).toMatch(/próprio bot/); expect(t.validate({ repo: 'eu/site', name: 'Ruim_Nome' })).toMatch(/name inválido/);
    expect(t.resource(p)).toContain('Worker site');
  });
  it('grava os 2 secrets (cifrados) e os 2 arquivos fixos; nenhum token vaza em arquivo', async () => {
    const { tools } = world(); const r = await tools['project.deploy']!.run(p, {} as never);
    expect(r).toMatchObject({ worker: 'site', branch: 'main' });
    const secrets = PUT.filter((c) => c.url.includes('/actions/secrets/')); expect(secrets.map((c) => c.url.split('/').pop()).sort()).toEqual(['CLOUDFLARE_ACCOUNT_ID', 'CLOUDFLARE_API_TOKEN']);
    for (const c of secrets) { expect(c.body.encrypted_value).toBeTruthy(); expect(JSON.stringify(c.body)).not.toContain('cft'); }
    const files = PUT.filter((c) => c.url.includes('/contents/')).map((c) => atob(c.body.content));
    expect(files.join('\n')).toContain('name = "site"'); expect(files.join('\n')).toContain('secrets.CLOUDFLARE_API_TOKEN'); expect(files.join('\n')).not.toContain('cft');
  });
  it('recusa: sem public/index.html e repositório de outra conta', async () => {
    await expect(world({ index: false }).tools['project.deploy']!.run(p, {} as never)).rejects.toThrow(/public\/index\.html/);
    await expect(world({ me: 'outro' }).tools['project.deploy']!.run(p, {} as never)).rejects.toThrow(/conta conectada/);
    expect(PUT.filter((c) => c.url.includes('/actions/secrets/') || c.url.includes('/contents/')).length).toBe(0); // nada foi gravado
  });
  it('check: sem execução ⇒ aguarda; em andamento ⇒ aguarda; falha ⇒ erro com link; sucesso ⇒ URL do site', async () => {
    const st = { key: 'k', attempt: 1, startedAt: Date.now() };
    expect((await world().tools['project.deploy']!.check!(p, st)).state).toBe('pending');
    const run = (status: string, conclusion: string | null) => [{ status, conclusion, created_at: new Date().toISOString(), html_url: 'https://github.com/eu/site/actions/runs/1' }];
    expect((await world({ runs: run('in_progress', null) }).tools['project.deploy']!.check!(p, st)).state).toBe('pending');
    await expect(world({ runs: run('completed', 'failure') }).tools['project.deploy']!.check!(p, st)).rejects.toThrow(/failure/);
    const ok = await world({ runs: run('completed', 'success') }).tools['project.deploy']!.check!(p, st);
    expect(ok).toMatchObject({ state: 'done', result: { url: 'https://site.conta.workers.dev' } });
  });
});

describe('banco do projeto: SQL seguro por padrão', () => {
  const ok = 'create table public.notas (id uuid primary key default gen_random_uuid(), user_id uuid references auth.users(id), texto text);\nalter table public.notas enable row level security;\ncreate policy "dono" on public.notas for all to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());';
  it('aceita tabela com RLS e política por usuário', () => expect(lintSql(ok)).toBeNull());
  it('recusa tabela sem RLS, política aberta, grant, drop, definer sem search_path e escrita em auth', () => {
    expect(lintSql('create table public.x (id int);')).toMatch(/RLS/);
    expect(lintSql(ok + '\ncreate policy "abre" on public.notas for select to anon using (true);')).toMatch(/aberta/);
    expect(lintSql(ok + '\ngrant all on public.notas to anon;')).toMatch(/GRANT/);
    expect(lintSql('drop schema public cascade;')).toMatch(/DROP/);
    expect(lintSql('create function f() returns int language sql security definer as $$ select 1 $$;')).toMatch(/search_path/);
    expect(lintSql('delete from auth.users;')).toMatch(/sistema/);
    expect(lintSql('alter table public.notas disable row level security;')).toMatch(/DISABLE/);
    expect(lintSql('-- só comentário')).toMatch(/comentários/); expect(lintSql('')).toMatch(/obrigatório/);
    expect(lintSql('x'.repeat(60_001))).toMatch(/grande/);
  });
  it('comentário não esconde nem simula comando', () => { expect(lintSql('-- drop schema x\n' + ok)).toBeNull(); expect(lintSql('/* ok */ drop schema x;')).toMatch(/DROP/); });
});

describe('Supabase: criar projeto, aplicar schema e levar chaves', () => {
  const REF = 'abcdefghij0123456789';
  const sql = 'create table public.notas (id int primary key);\nalter table public.notas enable row level security;';
  const sbWorld = (state: { status?: string; applied?: string | null; keys?: { secret: string | null } } = {}) => {
    const queries: string[] = []; const puts: Call[] = []; let created: unknown = null;
    const api = { query: async (_r: string, q: string) => { queries.push(q); if (/select sha from public\.uob_applied/.test(q)) { if (state.applied === undefined) throw new Error('relation does not exist'); return state.applied ? [{ sha: state.applied }] : []; } if (/select 1 from/.test(q)) return [{ '?column?': 1 }]; return []; },
      apiKeys: async () => ({ url: `https://${REF}.supabase.co`, publishable: 'sb_publishable_PUB', secret: state.keys?.secret === null ? null : 'sb_secret_SEGREDO' }) };
    const w = mk((c) => {
      if (c.url.endsWith('/user')) return { body: { login: 'eu' } };
      if (c.url.endsWith('/repos/eu/site')) return { body: { default_branch: 'main' } };
      if (c.url.endsWith('/actions/secrets/public-key')) return { body: { key: btoa(String.fromCharCode(...new Uint8Array(32).fill(7))), key_id: 'k1' } };
      if (c.url.includes('/actions/secrets/') && c.method === 'PUT') { puts.push(c); return { status: 201, body: {} }; }
      if (c.url.endsWith('/actions/secrets')) return { body: { secrets: puts.map((x) => ({ name: x.url.split('/').pop() })) } };
      if (c.url.includes('/contents/public/supabase-config.js')) { if (c.method === 'PUT') { puts.push(c); return { status: 201, body: {} }; } return undefined; }
    }, {
      supabase: async () => api,
      supabaseNew: async (o: { account: string; name: string }) => { created = o; return { ref: REF, name: o.name, status: 'COMING_UP', account: 'Conta A' }; },
      supabaseProjects: async () => ({ account: 'Conta A', projects: state.status ? [{ ref: REF, name: 'meu-app', status: state.status }] : [] }),
    });
    return { ...w, queries, puts, created: () => created };
  };
  it('create: exige conta e nome, cria e acompanha até ficar ativo', async () => {
    const w = sbWorld({ status: 'COMING_UP' }); const t = w.tools['supabase.project.create']!; const p = { account: 'conta a', name: 'meu-app' };
    expect(t.validate(p)).toBeNull(); expect(t.validate({ name: 'meu-app' })).toMatch(/account/); expect(t.validate({ account: 'x@y.com' })).toMatch(/name/); expect(t.validate({ ...p, region: 'x' })).toMatch(/region/);
    expect(await t.run(p, {} as never)).toMatchObject({ ref: REF, account: 'Conta A' }); expect(w.created()).toMatchObject({ account: 'conta a', name: 'meu-app' });
    expect((await t.check!(p, { startedAt: 0 } as never)).state).toBe('pending');
    expect((await sbWorld({ status: 'ACTIVE_HEALTHY' }).tools['supabase.project.create']!.check!(p, {} as never))).toMatchObject({ state: 'done', result: { ref: REF } });
    expect((await sbWorld().tools['supabase.project.create']!.check!(p, {} as never)).state).toBe('absent');
  });
  it('schema.apply: valida SQL, roda numa transação com marcador e é idempotente', async () => {
    const w = sbWorld({ applied: undefined }); const t = w.tools['supabase.schema.apply']!; const p = { projectRef: REF, name: 'inicial', sql };
    expect(t.validate(p)).toBeNull(); expect(t.validate({ ...p, sql: 'create table public.x (id int);' })).toMatch(/RLS/); expect(t.validate({ ...p, projectRef: 'x' })).toMatch(/projectRef/);
    expect((await t.check!(p, {} as never)).state).toBe('absent');
    await t.run(p, {} as never); const q = w.queries.find((x) => x.startsWith('begin;'))!; expect(q).toContain('commit;'); expect(q).toContain('uob_applied'); expect(q).toContain('enable row level security');
    const sha = (await t.run(p, {} as never) as { sha: string }).sha;
    expect((await sbWorld({ applied: sha }).tools['supabase.schema.apply']!.check!(p, {} as never)).state).toBe('done');
    await expect(sbWorld({ applied: 'outro' }).tools['supabase.schema.apply']!.check!(p, {} as never)).rejects.toThrow(/outro conteúdo/);
  });
  it('secrets.sync: chaves vão cifradas para os secrets; só a publishable e a URL ficam em arquivo; a secret nunca', async () => {
    const w = sbWorld(); const t = w.tools['project.secrets.sync']!; const p = { repo: 'eu/site', projectRef: REF };
    expect(t.validate(p)).toBeNull(); expect(t.validate({ ...p, repo: 'dono/app' })).toMatch(/próprio bot/);
    const r = await t.run(p, {} as never) as { secrets: string[] };
    expect(r.secrets).toEqual(['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY']);
    const sec = w.puts.filter((c) => c.url.includes('/actions/secrets/')); expect(sec).toHaveLength(3); for (const c of sec) expect(JSON.stringify(c.body)).not.toContain('SEGREDO');
    const cfg = atob(w.puts.find((c) => c.url.includes('supabase-config.js'))!.body.content);
    expect(cfg).toContain('sb_publishable_PUB'); expect(cfg).not.toContain('SEGREDO'); expect(JSON.stringify(r)).not.toContain('SEGREDO');
    expect((await t.check!(p, {} as never)).state).toBe('done');
    const noSecret = sbWorld({ keys: { secret: null } }); expect(((await noSecret.tools['project.secrets.sync']!.run(p, {} as never)) as { secrets: string[] }).secrets).toEqual(['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY']);
  });
  it('plano completo com banco passa na validação e cada etapa tem agente', async () => {
    const { validatePlan } = await import('@uob/engine'); const { tools } = sbWorld(); const repo = 'eu/site';
    const specs = [
      { id: 's1', tool: 'github.repo.create', params: { repo } },
      { id: 's2', tool: 'supabase.project.create', params: { account: 'conta a', name: 'meu-app' } },
      { id: 's3', tool: 'supabase.schema.apply', params: { projectRef: REF, name: 'inicial', sql }, dependsOn: ['s2'] },
      { id: 's4', tool: 'project.scaffold', params: { repo, branch: 'main', files }, dependsOn: ['s1'] },
      { id: 's5', tool: 'project.secrets.sync', params: { repo, projectRef: REF }, dependsOn: ['s3', 's4'] },
      { id: 's6', tool: 'project.deploy', params: { repo }, dependsOn: ['s5'] },
    ];
    expect(validatePlan(specs, tools)).toEqual([]);
  });
  it('SaaS completo (9 etapas): banco, código, chaves, deploy, chaves do Worker, login no endereço publicado e registro', async () => {
    const { validatePlan } = await import('@uob/engine'); const { tools } = sbWorld(); const repo = 'eu/site';
    const specs = [
      { id: 's1', tool: 'github.repo.create', params: { repo } },
      { id: 's2', tool: 'supabase.project.create', params: { account: 'conta a', name: 'site' } },
      { id: 's3', tool: 'supabase.schema.apply', params: { projectRef: '{{s2.ref}}', name: 'inicial', sql }, dependsOn: ['s2'] },
      { id: 's4', tool: 'project.scaffold', params: { repo, branch: 'main', files }, dependsOn: ['s1'] },
      { id: 's5', tool: 'project.secrets.sync', params: { repo, projectRef: '{{s2.ref}}' }, dependsOn: ['s2', 's3', 's4'] },
      { id: 's6', tool: 'project.deploy', params: { repo, name: 'site' }, dependsOn: ['s5'] },
      { id: 's7', tool: 'cloudflare.worker.secrets.sync', params: { name: 'site', projectRef: '{{s2.ref}}' }, dependsOn: ['s2', 's6'] },
      { id: 's8', tool: 'supabase.auth.urls', params: { projectRef: '{{s2.ref}}', url: '{{s6.url}}' }, dependsOn: ['s2', 's6'] },
      { id: 's9', tool: 'app.registry.upsert', params: { name: 'Site', repo, githubAccount: 'eu', supabaseAccount: 'conta a', workerName: 'site', supabaseRef: '{{s2.ref}}', siteUrl: '{{s6.url}}', status: 'em_construcao' }, dependsOn: ['s2', 's6', 's8'] },
    ];
    expect(validatePlan(specs, tools)).toEqual([]);
    expect(agentFor(tools['supabase.auth.urls']!)).toBe('database');
  });
  it('login no endereço publicado: preserva as URLs que já existiam, recusa localhost e confere o resultado', async () => {
    let cfg = { site_url: 'http://localhost:3000', uri_allow_list: 'http://localhost:5173' }; const patches: unknown[] = [];
    const api = { authConfig: async () => cfg, setAuthUrls: async (_r: string, site: string, allow: string[]) => { patches.push({ site, allow }); cfg = { site_url: site, uri_allow_list: allow.join(',') }; } };
    const { tools } = mk(() => undefined, { supabase: async () => api }); const t = tools['supabase.auth.urls']!;
    const p = { projectRef: REF, url: 'https://site.conta.workers.dev/' };
    expect(t.validate(p)).toBeNull(); expect(t.validate({ ...p, url: 'http://site.dev' })).toMatch(/url/); expect(t.validate({ ...p, url: 'https://localhost.dev' })).toMatch(/url/);
    expect((await t.check!(p, {} as never)).state).toBe('absent');
    expect(await t.run(p, {} as never)).toEqual({ siteUrl: 'https://site.conta.workers.dev', redirects: 3 });
    expect(patches[0]).toEqual({ site: 'https://site.conta.workers.dev', allow: ['http://localhost:5173', 'https://site.conta.workers.dev', 'https://site.conta.workers.dev/**'] });
    expect((await t.check!(p, {} as never)).state).toBe('done'); expect(await t.verify!(p, {} as never, {} as never)).toBe(true);
  });
});

describe('Cloudflare: variáveis e secrets do Worker', () => {
  const REF = 'abcdefghij0123456789';
  const keys = { url: 'https://abc.supabase.co', publishable: 'sb_publishable_xyz', secret: 'sb_secret_TOPSECRET_value_123' };
  const world = (workerExists = true, have: string[] = []) => mk((c) => {
    if (c.url.endsWith(`/workers/scripts/meu-site/settings`)) return workerExists ? cfOk({}) : { status: 404, body: { success: false, errors: [{ message: 'not found' }] } };
    if (c.url.endsWith('/secrets') && c.method === 'PUT') return cfOk({ name: c.body.name });
    if (c.url.endsWith('/secrets') && c.method === 'GET') return cfOk(have.map((name) => ({ name, type: 'secret_text' })));
    return undefined;
  }, { supabase: async () => ({ apiKeys: async () => keys }) });
  it('variáveis: só nomes em maiúsculas, sem segredo e sem nome de segredo; entram no wrangler.toml', () => {
    expect(badVars(undefined)).toBeNull(); expect(badVars({ APP_NAME: 'Loja' })).toBeNull();
    expect(badVars({ app: 'x' })).toMatch(/nome de variável/); expect(badVars({ SUPABASE_SECRET_KEY: 'x' })).toMatch(/segredos/); expect(badVars({ API_KEY: 'x' })).toMatch(/segredos/);
    expect(badVars({ A_B: 'ghp_' + 'x'.repeat(36) })).toMatch(/segredo/); expect(badVars({ A_B: 'x'.repeat(201) })).toMatch(/200/); expect(badVars({ A_B: 1 })).toMatch(/texto/);
    expect(badVars(Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`V_${i}`, 'x'])))).toMatch(/10/); expect(badVars([1])).toMatch(/objeto/);
    const toml = SITE_WRANGLER('meu-site', { APP_NAME: 'Loja "X"' }); expect(toml).toContain('[vars]'); expect(toml).toContain('APP_NAME = "Loja \\"X\\""'); expect(SITE_WRANGLER('meu-site')).not.toContain('[vars]');
    const { tools } = mk(() => undefined); expect(tools['project.deploy']!.validate({ repo: 'eu/site', vars: { token: 'x' } })).toMatch(/nome de variável/); expect(tools['project.deploy']!.validate({ repo: 'eu/site', vars: { APP_NAME: 'Loja' } })).toBeNull();
  });
  it('secrets do Worker: valida, exige Worker publicado, envia pela API e não devolve valores', async () => {
    const w = world(); const t = w.tools['cloudflare.worker.secrets.sync']!; const p = { name: 'meu-site', projectRef: REF };
    expect(t.validate(p)).toBeNull(); expect(t.validate({ ...p, name: 'Meu Site' })).toMatch(/name/); expect(t.validate({ ...p, projectRef: 'x' })).toMatch(/projectRef/);
    const r = await t.run(p, {} as never) as { secrets: string[] };
    expect(r.secrets).toEqual(['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY', 'SUPABASE_SECRET_KEY']);
    const puts = w.calls.filter((c) => c.method === 'PUT'); expect(puts.map((c) => c.body.name)).toEqual(r.secrets); expect(puts.every((c) => c.body.type === 'secret_text')).toBe(true);
    expect(puts.find((c) => c.body.name === 'SUPABASE_SECRET_KEY')!.body.text).toBe(keys.secret);
    expect(JSON.stringify(r)).not.toContain('TOPSECRET'); expect(t.resource(p)).not.toContain('TOPSECRET');
    await expect(world(false).tools['cloudflare.worker.secrets.sync']!.run(p, {} as never)).rejects.toThrow(/publique o site primeiro/);
    expect((await world(true, ['SUPABASE_URL', 'SUPABASE_PUBLISHABLE_KEY']).tools['cloudflare.worker.secrets.sync']!.check!(p, {} as never)).state).toBe('done');
    expect((await world(true, []).tools['cloudflare.worker.secrets.sync']!.check!(p, {} as never)).state).toBe('absent');
  });
  it('agente de chaves separado: o plano completo (deploy → chaves do Worker → registro) passa na validação', async () => {
    const { validatePlan } = await import('@uob/engine'); const { tools } = world();
    const steps = [
      { id: 's1', tool: 'github.repo.create', params: { repo: 'eu/meu-site' } },
      { id: 's2', tool: 'supabase.project.create', params: { account: 'conta-a', name: 'meu-site' } },
      { id: 's3', tool: 'project.secrets.sync', params: { repo: 'eu/meu-site', projectRef: '{{s2.ref}}' }, dependsOn: ['s1', 's2'] },
      { id: 's4', tool: 'project.deploy', params: { repo: 'eu/meu-site', name: 'meu-site', vars: { APP_NAME: 'Loja' } }, dependsOn: ['s3'] },
      { id: 's5', tool: 'cloudflare.worker.secrets.sync', params: { name: 'meu-site', projectRef: '{{s2.ref}}' }, dependsOn: ['s2', 's4'] }];
    expect(validatePlan(steps as never, tools)).toEqual([]);
    expect(agentFor(tools['cloudflare.worker.secrets.sync']!)).toBe('secrets'); expect(agentFor(tools['project.secrets.sync']!)).toBe('secrets'); expect(agentFor(tools['project.deploy']!)).toBe('cloud');
  });
  it('cleanApp aceita acentos no nome e gera id sem acento', async () => {
    const { cleanApp } = await import('../../../apps/api/src/tools.js');
    const r = cleanApp({ name: 'Calendário de Aulas', status: 'em_construcao' });
    expect(r.rec?.name).toBe('Calendário de Aulas'); expect(r.rec?.id).toBe('calendario-de-aulas');
    expect(cleanApp({ name: 'a<b>' }).error).toMatch(/name inválido/);
  });
  it('cleanApp completa repositório e Worker a partir do nome do app', async () => {
    const { cleanApp } = await import('../../../apps/api/src/tools.js');
    const a = cleanApp({ name: 'Calendário', repo: 'corretoresdabahiacom-create', githubAccount: 'corretoresdabahiacom-create', workerName: 'Teste', status: 'em_construcao' });
    expect(a.error).toBeUndefined(); expect(a.rec?.repo).toBe('corretoresdabahiacom-create/calendario'); expect(a.rec?.workerName).toBe('teste');
    const b = cleanApp({ name: 'Calendário', githubAccount: 'meu-user', status: 'planejado' });
    expect(b.rec?.repo).toBe('meu-user/calendario'); expect(b.rec?.workerName).toBe('calendario');
    expect(cleanApp({ name: 'Calendário', githubAccount: 'a', repo: 'outro/x', status: 'planejado' }).error).toMatch(/conta GitHub/);
  });
  it('cleanApp: destino da migração só com dados públicos', async () => {
    const { cleanApp } = await import('../../../apps/api/src/tools.js');
    const ok = cleanApp({ name: 'Calendário', migrateProvider: 'neon', migrateTarget: 'calendario', migrateAccount: 'eu@mail.com', status: 'planejado' });
    expect(ok.error).toBeUndefined(); expect(ok.rec).toMatchObject({ migrateProvider: 'neon', migrateTarget: 'calendario', migrateAccount: 'eu@mail.com' });
    expect(cleanApp({ name: 'App', migrateProvider: 'oracle', status: 'planejado' }).error).toMatch(/migrateProvider/);
    expect(cleanApp({ name: 'App', migrateAccount: 'napi_' + 'x'.repeat(40), status: 'planejado' }).error).toMatch(/migrateAccount/);
  });
  it('Neon: verifica a API key lendo os projetos (só leitura)', async () => {
    const { verifyNeon } = await import('../../connectors/src/verify.js');
    const f = (async (u: string, i?: RequestInit) => { expect(String(u)).toContain('console.neon.tech/api/v2/projects'); expect((i?.headers as Record<string, string>).authorization).toBe('Bearer napi_ok');
      return new Response(JSON.stringify({ projects: [{ id: 'p1', name: 'calendario' }] }), { status: 200 }); }) as unknown as typeof fetch;
    const r = await verifyNeon('napi_ok', f); expect(r.ok).toBe(true); expect(r.details[0]).toContain('calendario');
    const bad = await verifyNeon('x', (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch); expect(bad.ok).toBe(false);
  });
  it('chat do app: pode criar o repositório e o banco do PRÓPRIO app (fluxo Adicionar App), nunca de outro', async () => {
    const { scopeErrors } = await import('../../../apps/api/src/index.js');
    const app = { id: 'calendario', name: 'Calendário', repo: 'eu/calendario', githubAccount: 'eu', supabaseAccount: 'conta a', workerName: 'calendario', status: 'planejado', createdAt: 0, updatedAt: 0 } as const;
    expect(scopeErrors(app as never, [{ id: 's1', tool: 'github.repo.create', params: { repo: 'eu/calendario' } }, { id: 's2', tool: 'supabase.project.create', params: { account: 'Conta A', name: 'calendario' } }])).toEqual([]);
    expect(scopeErrors(app as never, [{ id: 's1', tool: 'github.repo.create', params: { repo: 'eu/outro' } }]).join()).toMatch(/só dá para criar o repositório dele/);
    expect(scopeErrors(app as never, [{ id: 's2', tool: 'supabase.project.create', params: { account: 'outra', name: 'x' } }]).join()).toMatch(/conta Supabase deste app/);
    expect(scopeErrors({ ...app, supabaseRef: 'abcdefghij0123456789' } as never, [{ id: 's2', tool: 'supabase.project.create', params: { account: 'conta a', name: 'x' } }]).join()).toMatch(/já tem projeto Supabase/);
  });
});
