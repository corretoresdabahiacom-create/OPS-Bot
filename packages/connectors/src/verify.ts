export interface VerifyResult { ok: boolean; details: string[]; warnings: string[]; error?: string }
const fail = (error: string): VerifyResult => ({ ok: false, details: [], warnings: [], error });

export async function verifyGithub(token: string, repo: string | undefined, f: typeof fetch): Promise<VerifyResult> {
  const h = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'universal-ops-bot', 'x-github-api-version': '2022-11-28' };
  const u = await f('https://api.github.com/user', { headers: h });
  if (u.status === 401) return fail('Token do GitHub inválido ou expirado.');
  if (!u.ok) return fail(`GitHub respondeu ${u.status}.`);
  const user = (await u.json()) as { login?: string };
  const details = [`Usuário: ${user.login ?? '?'}`]; const warnings: string[] = [];
  if (/^(ghp|gho)_/.test(token)) warnings.push('Token clássico tem acesso amplo. Funciona, mas quando puder troque por um token fine-grained restrito a este repositório.');
  if (repo) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return fail('Repositório inválido: use dono/nome.');
    const r = await f(`https://api.github.com/repos/${repo}`, { headers: h });
    if (r.status === 404) return fail('O token não enxerga esse repositório: selecione-o em "Repository access" ao criar o token.');
    if (!r.ok) return fail(`GitHub respondeu ${r.status} ao ler o repositório.`);
    const j = (await r.json()) as { full_name: string; private: boolean; permissions?: { push?: boolean } };
    details.push(`Repositório: ${j.full_name} (${j.private ? 'privado' : 'público'})`);
    if (j.permissions?.push === false) warnings.push('Sem permissão de escrita: ative "Contents: Read and write".');
    else details.push('Escrita no repositório: ok');
  }
  return { ok: true, details, warnings };
}

export async function verifyCloudflare(token: string, f: typeof fetch): Promise<VerifyResult> {
  const h = { authorization: `Bearer ${token}` };
  const active = async (url: string) => {
    const r = await f(url, { headers: h }).catch(() => null);
    const j = r ? ((await r.json().catch(() => null)) as { success?: boolean; result?: { status?: string } } | null) : null;
    return Boolean(r?.ok && j?.success && j.result?.status === 'active');
  };
  const a = await f('https://api.cloudflare.com/client/v4/accounts', { headers: h }).catch(() => null);
  const accs = a?.ok ? (((await a.json()) as { result?: { id: string; name: string }[] }).result ?? []) : [];
  // Token de usuário verifica em /user/tokens/verify; token de conta, em /accounts/{id}/tokens/verify.
  let kind = '';
  if (await active('https://api.cloudflare.com/client/v4/user/tokens/verify')) kind = 'usuário';
  else for (const acc of accs) if (await active(`https://api.cloudflare.com/client/v4/accounts/${acc.id}/tokens/verify`)) { kind = 'conta'; break; }
  if (!kind) return fail('Token da Cloudflare inválido ou inativo. Crie um API Token em Profile → API Tokens (modelo Edit Cloudflare Workers).');
  const details = [`Token de ${kind} ativo`]; const warnings: string[] = [];
  if (accs.length) details.push(`Conta(s): ${accs.map((x) => x.name).join(', ')}`); else warnings.push('O token não lê contas: adicione "Account · Account Settings · Read".');
  return { ok: true, details, warnings };
}

/** Neon (Postgres grátis): valida a API key lendo os projetos. Só leitura. */
export async function neonProjects(token: string, f: typeof fetch): Promise<{ id: string; name: string }[] | null> {
  const r = await f('https://console.neon.tech/api/v2/projects?limit=100', { headers: { authorization: `Bearer ${token}`, accept: 'application/json' } }).catch(() => null);
  if (!r?.ok) return null;
  return (((await r.json().catch(() => ({}))) as { projects?: { id: string; name: string }[] }).projects ?? []).map((p) => ({ id: p.id, name: p.name }));
}
export async function verifyNeon(token: string, f: typeof fetch): Promise<VerifyResult> {
  const ps = await neonProjects(token, f);
  if (!ps) return fail('API key do Neon recusada. Crie em console.neon.tech → Account settings → API keys.');
  return { ok: true, details: [`${ps.length} projeto(s) no Neon${ps.length ? `: ${ps.map((p) => p.name).join(', ')}` : ''}`], warnings: [] };
}
