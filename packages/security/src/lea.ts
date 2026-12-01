/**
 * LEA — política de comandos locais (Windows/PowerShell).
 * Fonte única da verdade: este arquivo gera `lea/policy.json` (scripts/gen-lea.mjs), que o LEA em PowerShell lê com o MESMO algoritmo.
 * Nada aqui usa shell: o LEA executa `exe + array de argumentos`, então metacaracteres não têm efeito; ainda assim são recusados.
 * Princípio: lista de permissão. O que não está na tabela é negado.
 */
export type LeaClass = 'read' | 'exec' | 'write' | 'denied';
export type ArgKind = 'path' | 'ref' | 'pkg' | 'script' | 'text' | 'num' | 'free';
export interface LeaRule {
  sub: string[];                 // subcomando(s) que identificam a regra
  cls: Exclude<LeaClass, 'denied'>;
  flags?: string[];              // flags aceitas (exatas; terminadas em "=" aceitam valor)
  valueFlags?: Record<string, ArgKind>; // flags que consomem o próximo argumento
  maxPos?: number;               // máximo de argumentos posicionais
  pos?: ArgKind;                 // tipo dos posicionais
  requireFirst?: string;         // ex.: npx exige --no-install primeiro
  tools?: string[];              // npx: ferramentas permitidas
  deny?: string[];               // nomes de script/pacote proibidos
}
export interface LeaExe { rules: LeaRule[] }
export interface LeaPolicy { version: number; kinds: Record<ArgKind, string>; redact: string[]; exes: Record<string, LeaExe>; sensitive: string[]; writeDenyExt: string[]; maxWrite: number; maxArgs: number }

const GIT_NOCOLOR = ['--no-color'];
export const LEA_POLICY: LeaPolicy = {
  version: 1,
  kinds: { path: '^[\\w .@()+,=#\\-/\\\\]{1,200}$', ref: '^[\\w][\\w./@^~-]{0,100}$', pkg: '^(@[\\w.-]+/)?[\\w.-]+(@[\\w.~*=-]+)?$', script: '^[\\w:-]{1,40}$', text: '^[^\\u0000-\\u001f]{1,300}$', num: '^\\d{1,4}$', free: '^[\\w@./:=,\\\\-]{1,100}$' },
  redact: ['gh[pousr]_[A-Za-z0-9]{20,}', 'github_pat_[A-Za-z0-9_]{20,}', 'sk-[A-Za-z0-9-_]{20,}', 'sb_secret_[A-Za-z0-9_-]{10,}', 'sbp_[A-Za-z0-9_]{20,}', 'eyJ[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}\\.[A-Za-z0-9_-]{10,}', '(?<=(?:password|passwd|secret|token|api[_-]?key)\\s*[=:]\\s*)[\"\']?[^\\s\"\']+'],
  maxWrite: 200_000, maxArgs: 40,
  sensitive: ['(^|/)\\.env[^/]*$', '(^|/)\\.(ssh|aws|gnupg|azure|kube)(/|$)', '(^|/)\\.(npmrc|netrc|git-credentials|pypirc)$', '(^|/)id_(rsa|ed25519|ecdsa|dsa)[^/]*$',
    '\\.(pem|key|pfx|p12|kdbx|ppk|jks)$', '(^|/)(credentials?|secrets?)[^/]*$', '(^|/)appdata(/|$)', '(^|/)uob-lea(/|$)', '(^|/)\\.dev\\.vars$'],
  writeDenyExt: ['ps1', 'psm1', 'bat', 'cmd', 'exe', 'dll', 'msi', 'vbs', 'vbe', 'lnk', 'reg', 'scr', 'com', 'jar', 'sh'],
  exes: {
    git: { rules: [
      { sub: ['status'], cls: 'read', flags: ['-s', '--short', '-b', '--branch', '--porcelain', '-uno'], maxPos: 0 },
      { sub: ['diff'], cls: 'read', flags: ['--stat', '--name-only', '--name-status', '--cached', '--staged', '-w', ...GIT_NOCOLOR], maxPos: 3, pos: 'path' },
      { sub: ['log'], cls: 'read', flags: ['--oneline', '--stat', '--graph', '--decorate', '--name-only', ...GIT_NOCOLOR, '--max-count='], valueFlags: { '-n': 'num' }, maxPos: 2, pos: 'ref' },
      { sub: ['show'], cls: 'read', flags: ['--stat', '--name-only', ...GIT_NOCOLOR], maxPos: 1, pos: 'ref' },
      { sub: ['branch'], cls: 'read', flags: ['--show-current', '-a', '-r', '-v'], maxPos: 0 },
      { sub: ['branch'], cls: 'write', maxPos: 1, pos: 'ref' },
      { sub: ['rev-parse'], cls: 'read', flags: ['--abbrev-ref', '--short', '--show-toplevel', '--is-inside-work-tree'], maxPos: 2, pos: 'ref' },
      { sub: ['ls-files'], cls: 'read', flags: ['-m', '-o', '--others', '--exclude-standard'], maxPos: 0 },
      { sub: ['remote'], cls: 'read', flags: ['-v'], maxPos: 0 },
      { sub: ['tag'], cls: 'read', flags: ['-l'], maxPos: 0 },
      { sub: ['tag'], cls: 'write', maxPos: 1, pos: 'ref' },
      { sub: ['fetch'], cls: 'exec', flags: ['--prune', '--all'], maxPos: 0 },
      { sub: ['pull'], cls: 'exec', flags: ['--ff-only'], maxPos: 0 },
      { sub: ['add'], cls: 'write', flags: ['-A', '--all', '-u'], maxPos: 20, pos: 'path' },
      { sub: ['commit'], cls: 'write', flags: ['-a'], valueFlags: { '-m': 'text' }, maxPos: 0 },
      { sub: ['checkout'], cls: 'write', valueFlags: { '-b': 'ref' }, maxPos: 1, pos: 'ref' },
      { sub: ['switch'], cls: 'write', valueFlags: { '-c': 'ref' }, maxPos: 1, pos: 'ref' },
      { sub: ['merge'], cls: 'write', flags: ['--no-ff', '--ff-only', '--abort'], maxPos: 1, pos: 'ref' },
      { sub: ['stash'], cls: 'read', flags: ['list'], maxPos: 0 },
    ] },
    npm: { rules: [
      { sub: ['ls'], cls: 'read', flags: ['--depth=', '--json', '--all'], maxPos: 0 },
      { sub: ['list'], cls: 'read', flags: ['--depth=', '--json', '--all'], maxPos: 0 },
      { sub: ['outdated'], cls: 'read', flags: ['--json'], maxPos: 0 },
      { sub: ['audit'], cls: 'read', flags: ['--json', '--omit=dev'], maxPos: 0 },
      { sub: ['--version'], cls: 'read', maxPos: 0 },
      { sub: ['ci'], cls: 'exec', flags: ['--ignore-scripts', '--no-audit', '--no-fund'], maxPos: 0 },
      { sub: ['install'], cls: 'exec', flags: ['--ignore-scripts', '--no-audit', '--no-fund', '--save-dev', '-D', '--save-exact'], maxPos: 6, pos: 'pkg' },
      { sub: ['i'], cls: 'exec', flags: ['--ignore-scripts', '--no-audit', '--no-fund', '--save-dev', '-D', '--save-exact'], maxPos: 6, pos: 'pkg' },
      { sub: ['test'], cls: 'exec', maxPos: 0 },
      { sub: ['run'], cls: 'exec', maxPos: 1, pos: 'script', deny: ['publish', 'prepublish', 'deploy', 'release', 'postinstall', 'preinstall', 'login'] },
    ] },
    npx: { rules: [{ sub: [], cls: 'exec', requireFirst: '--no-install', tools: ['tsc', 'vitest', 'eslint', 'prettier', 'vite', 'tsx', 'jest'], maxPos: 12, pos: 'free' }] },
    node: { rules: [
      { sub: ['--version'], cls: 'read', maxPos: 0 },
      { sub: [], cls: 'exec', maxPos: 1, pos: 'path' },
    ] },
    python: { rules: [
      { sub: ['--version'], cls: 'read', maxPos: 0 },
      { sub: ['-m', 'pytest'], cls: 'exec', maxPos: 8, pos: 'free' },
      { sub: ['-m', 'unittest'], cls: 'exec', maxPos: 8, pos: 'free' },
      { sub: [], cls: 'exec', maxPos: 1, pos: 'path' },
    ] },
    dotnet: { rules: [
      { sub: ['--info'], cls: 'read', maxPos: 0 },
      { sub: ['build'], cls: 'exec', flags: ['--no-restore', '-c', 'Release', 'Debug'], maxPos: 2, pos: 'free' },
      { sub: ['test'], cls: 'exec', flags: ['--no-restore', '--no-build'], maxPos: 2, pos: 'free' },
      { sub: ['restore'], cls: 'exec', maxPos: 1, pos: 'path' },
    ] },
  },
};
LEA_POLICY.exes.py = LEA_POLICY.exes.python!;

/* ───────── Caminhos ───────── */
export const normPath = (p: string) => p.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/$/, '').toLowerCase();
const WIN_DRIVE = /^[a-z]:\//;
/** Caminho absoluto "limpo": sem .., sem UNC/device (\\?\), sem fluxos alternativos (:), sem ~ nem controle. */
export function cleanAbs(p: string): boolean {
  if (!p || p.length > 260 || /[\u0000-\u001f]/.test(p)) return false;
  if (/^[\\/]{2}/.test(p)) return false; // UNC (\\\\servidor\\pasta) e caminhos de dispositivo (\\\\?\\)
  const n = normPath(p);
  if (n.includes('~')) return false;
  if (n.split('/').some((s) => s === '..' || s === '.')) return false;
  const rest = WIN_DRIVE.test(n) ? n.slice(2) : n;
  return !rest.includes(':') && (WIN_DRIVE.test(n) || n.startsWith('/'));
}
export function insideRoots(p: string, roots: string[]): boolean {
  if (!cleanAbs(p) || !roots.length) return false;
  const n = normPath(p);
  return roots.some((r) => { if (!cleanAbs(r)) return false; const rn = normPath(r); return n === rn || n.startsWith(rn + '/'); });
}
/** Caminho relativo seguro (dentro do cwd). */
export function cleanRel(p: string): boolean {
  if (!p || p.length > 200 || /[\u0000-\u001f]/.test(p)) return false;
  const n = p.replace(/\\/g, '/');
  if (n.startsWith('/') || n.startsWith('~') || WIN_DRIVE.test(n.toLowerCase()) || n.includes(':')) return false;
  return !n.split('/').some((s) => s === '..' || s === '');
}
export const isSensitive = (rel: string, p = LEA_POLICY) => p.sensitive.some((re) => new RegExp(re, 'i').test(normPath(rel)));

const KIND_RE = Object.fromEntries(Object.entries(LEA_POLICY.kinds).map(([k, v]) => [k, new RegExp(v)])) as Record<ArgKind, RegExp>;
function argOk(kind: ArgKind, a: string): boolean {
  if (!KIND_RE[kind].test(a)) return false;
  if (kind === 'path') return cleanRel(a) && !isSensitive(a);
  if (kind === 'ref') return !a.includes('..') && !a.endsWith('/') && !a.endsWith('.lock');
  if (kind === 'free') return !a.includes('..') && !/^([a-z]:)?[\\/]/i.test(a) && !isSensitive(a);
  return true;
}
const baseExe = (e: string) => e.toLowerCase().replace(/\.(exe|cmd)$/, '');

export interface Classified { cls: LeaClass; reasons: string[] }
/** Classifica um comando (exe + args). Lista de permissão: nada fora da tabela passa. */
export function classifyCommand(executable: string, args: string[], policy: LeaPolicy = LEA_POLICY): Classified {
  const no = (r: string): Classified => ({ cls: 'denied', reasons: [r] });
  if (/[\\/]/.test(executable)) return no('Use só o nome do executável (sem caminho): o LEA o procura no PATH do sistema.');
  const exe = baseExe(executable);
  const ex = Object.prototype.hasOwnProperty.call(policy.exes, exe) ? policy.exes[exe] : undefined;
  if (!ex) return no(`Executável não autorizado: ${executable}`);
  if (!Array.isArray(args) || args.length > policy.maxArgs || args.some((a) => typeof a !== 'string' || a.length > 300 || a.includes('\u0000'))) return no('Argumentos inválidos.');
  const lowArgs = args.map((a) => a.toLowerCase());
  const best: string[] = [];
  for (const rule of ex.rules) {
    if (rule.sub.length > args.length || !rule.sub.every((s, i) => lowArgs[i] === s.toLowerCase())) continue;
    const rest = args.slice(rule.sub.length); const why = matchRule(rule, rest);
    if (!why) return { cls: rule.cls, reasons: [] };
    best.push(why);
  }
  return no(best[0] ?? `Subcomando não autorizado para ${exe}: ${args[0] ?? '(nenhum)'}`);
}
function matchRule(rule: LeaRule, rest: string[]): string | null {
  let i = 0;
  if (rule.requireFirst) { if (rest[0] !== rule.requireFirst) return `Exige ${rule.requireFirst} (nunca baixa pacotes).`; i = 1; if (!rule.tools!.includes(rest[i] ?? '')) return `Ferramenta não autorizada: ${rest[i] ?? '(nenhuma)'}`; i++; }
  let pos = 0;
  for (; i < rest.length; i++) {
    const a = rest[i]!;
    if (rule.valueFlags && a in rule.valueFlags) { const v = rest[++i]; if (v === undefined || !argOk(rule.valueFlags[a]!, v)) return `Valor inválido para ${a}.`; continue; }
    if (a.startsWith('-')) {
      if (rule.pos === 'free') { if (!KIND_RE.free.test(a) || a.includes('..')) return `Flag inválida: ${a}`; continue; }
      if (rule.flags?.some((f) => f === a || (f.endsWith('=') && a.startsWith(f) && /^[\w.,-]{0,40}$/.test(a.slice(f.length))))) continue;
      return `Flag não autorizada: ${a}`;
    }
    if (rule.flags?.includes(a)) continue; // palavras-flag (ex.: stash list, Release)
    if (++pos > (rule.maxPos ?? 0)) return 'Argumentos demais para este subcomando.';
    if (rule.deny?.includes(a)) return `Script proibido (use as ferramentas de deploy do bot): ${a}`;
    if (!argOk(rule.pos ?? 'free', a)) return `Argumento inválido: ${a.slice(0, 40)}`;
  }
  return null;
}

/* ───────── Jobs locais ───────── */
export type LeaJob =
  | { kind: 'cmd'; exe: string; args: string[]; cwd: string }
  | { kind: 'file.read'; cwd: string; path: string }
  | { kind: 'file.write'; cwd: string; path: string; content: string }
  | { kind: 'dir.list'; cwd: string; path?: string };

const DANGER_TEXT = [/[;&|`]/, /\$\(/, /\b(iex|invoke-expression|invoke-webrequest|iwr|start-bitstransfer)\b/i, /-enc(odedcommand)?\b/i, /\b(set-executionpolicy|runas|schtasks)\b/i];
/** Valida um job inteiro contra as raízes autorizadas (as do dispositivo ∩ as do arquivo local do usuário). */
export function validateLeaJob(job: LeaJob, roots: string[], policy: LeaPolicy = LEA_POLICY): { ok: boolean; cls: LeaClass; reasons: string[] } {
  const deny = (...r: string[]) => ({ ok: false, cls: 'denied' as LeaClass, reasons: r });
  if (!job || typeof job !== 'object') return deny('Job inválido.');
  if (!insideRoots(job.cwd, roots)) return deny('Diretório fora do escopo autorizado.');
  if (job.kind === 'cmd') {
    if (typeof job.exe !== 'string' || !Array.isArray(job.args)) return deny('Job inválido.');
    for (let i = 0; i < job.args.length; i++) { const a = job.args[i]; if (typeof a === 'string' && job.args[i - 1] !== '-m' && DANGER_TEXT.some((re) => re.test(a))) return deny(`Padrão bloqueado em argumento: ${a.slice(0, 40)}`); }
    const c = classifyCommand(job.exe, job.args, policy);
    return { ok: c.cls !== 'denied', cls: c.cls, reasons: c.reasons };
  }
  if (job.kind === 'file.read' || job.kind === 'file.write') {
    if (!cleanRel(job.path)) return deny('Caminho inválido (use caminho relativo, sem ..).');
    if (isSensitive(job.path, policy)) return deny('Caminho sensível (segredos/credenciais): bloqueado.');
    if (job.kind === 'file.read') return { ok: true, cls: 'read', reasons: [] };
    const n = normPath(job.path);
    if (/(^|\/)(\.git|node_modules|\.uob-backup)(\/|$)/.test(n)) return deny('Escrita em .git, node_modules ou backups é bloqueada.');
    const ext = n.split('.').pop() ?? '';
    if (n.includes('.') && policy.writeDenyExt.includes(ext)) return deny(`Extensão ${ext} não pode ser gravada (evita criar executáveis/scripts de inicialização).`);
    if (typeof job.content !== 'string' || job.content.length > policy.maxWrite) return deny(`Conteúdo grande demais (máx. ${policy.maxWrite} caracteres).`);
    return { ok: true, cls: 'write', reasons: [] };
  }
  if (job.kind === 'dir.list') {
    if (job.path && (!cleanRel(job.path) || isSensitive(job.path, policy))) return deny('Caminho inválido ou sensível.');
    return { ok: true, cls: 'read', reasons: [] };
  }
  return deny('Tipo de job desconhecido.');
}

/** Raiz autorizada: absoluta e limpa, nunca a unidade inteira nem pastas do sistema. */
export function rootOk(r: string): boolean {
  if (!cleanAbs(r)) return false;
  const seg = normPath(r).replace(/^[a-z]:/, '').split('/').filter(Boolean);
  if (seg.length < 1) return false;
  if (['windows', 'program files', 'program files (x86)', 'programdata', 'system32', 'users', 'usr', 'etc', 'bin', 'var', 'root', 'home'].includes(seg[0]!) && seg.length < 3) return false;
  return !seg.some((x) => x === 'system32' || x === 'appdata' || x === '.ssh');
}
