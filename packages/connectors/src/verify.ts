export interface VerifyResult { ok: boolean; details: string[]; warnings: string[]; error?: string }
const fail = (error: string): VerifyResult => ({ ok: false, details: [], warnings: [], error });

export async function verifyGithub(token: string, repo: string | undefined, f: typeof fetch): Promise<VerifyResult> {
  const h = { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'user-agent': 'universal-ops-bot', 'x-github-api-version': '2022-11-28' };
  const u = await f('https://api.github.com/user', { headers: h });
  if (u.status === 401) return fail('Token do GitHub inválido ou expirado.');
  if (!u.ok) return fail(`GitHub respondeu ${u.status}.`);
  const user = (await u.json()) as { login?: string };
  const details = [`Usuário: ${user.login ?? '?'}`]; const warnings: string[] = [];
  if (/^(ghp|gho)_/.test(token)) warnings.push('Token clássico tem acesso amplo: prefira um token fine-grained restrito a este repositório.');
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
  const v = await f('https://api.cloudflare.com/client/v4/user/tokens/verify', { headers: h });
  const j = (await v.json().catch(() => null)) as { success?: boolean; result?: { status?: string } } | null;
  if (!v.ok || !j?.success || j.result?.status !== 'active') return fail('Token da Cloudflare inválido ou inativo. Crie um API Token em Profile → API Tokens.');
  const details = ['Token ativo']; const warnings: string[] = [];
  const a = await f('https://api.cloudflare.com/client/v4/accounts', { headers: h }).catch(() => null);
  const names = a?.ok ? (((await a.json()) as { result?: { name: string }[] }).result ?? []).map((x) => x.name) : [];
  if (names.length) details.push(`Conta(s): ${names.join(', ')}`); else warnings.push('O token não lê contas: adicione "Account · Account Settings · Read" se for usar Workers.');
  return { ok: true, details, warnings };
}
