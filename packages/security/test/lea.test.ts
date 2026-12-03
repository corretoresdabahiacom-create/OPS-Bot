/// <reference types="node" />
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { LEA_POLICY, classifyCommand, cleanAbs, insideRoots, rootOk, validateLeaJob } from '../src/lea';

const ROOTS = ['C:\\Projetos'];
const cwd = 'C:\\Projetos\\app';
const cls = (exe: string, args: string[]) => classifyCommand(exe, args).cls;

describe('LEA — política de comandos (lista de permissão)', () => {
  it('leitura, execução e escrita de projeto passam; o resto é negado', () => {
    expect(cls('git', ['status'])).toBe('read'); expect(cls('npm', ['ci'])).toBe('exec'); expect(cls('npm', ['run', 'build'])).toBe('exec');
    expect(cls('git', ['commit', '-m', 'feat: x; y'])).toBe('write'); expect(cls('npx', ['--no-install', 'vitest', 'run'])).toBe('exec');
  });
  it.each([
    ['git', ['push']], ['git', ['push', '--force']], ['git', ['reset', '--hard']], ['git', ['clean', '-fdx']], ['git', ['config', 'core.editor', 'x']], ['git', ['-c', 'x=y', 'status']], ['git', ['rebase', '-i']],
    ['npm', ['publish']], ['npm', ['run', 'deploy']], ['npm', ['exec', 'x']], ['npm', ['install', '-g', 'x']], ['npm', ['config', 'set', 'x', 'y']], ['npm', ['login']],
    ['npx', ['cowsay']], ['npx', ['--no-install', 'cowsay']], ['node', ['-e', 'x']], ['node', ['-p', 'x']], ['python', ['-c', 'x']], ['dotnet', ['publish']],
    ['powershell', ['-Command', 'x']], ['pwsh', ['-c', 'x']], ['cmd', ['/c', 'del', '*']], ['curl', ['x']], ['wget', ['x']], ['rm', ['-rf', '.']], ['Remove-Item', ['x']], ['iex', ['x']], ['reg', ['add']], ['schtasks', ['/create']],
    ['C:\\Windows\\System32\\git.exe', ['status']], ['..\\git.exe', ['status']], ['git.ps1', ['status']], ['constructor', []], ['__proto__', []], ['toString', []],
  ] as [string, string[]][])('nega %s %s', (e, a) => expect(cls(e, a)).toBe('denied'));
  it('argumentos com caracteres de shell/cmd.exe, caminhos absolutos e segredos são negados', () => {
    for (const a of ['a&b', 'a|b', 'a>b', 'a%PATH%', 'a^b', '$(x)', '`x`', 'a"b', '..\\x', 'C:\\x', '/etc/passwd', '.env', 'a/.ssh/id_rsa']) expect(cls('git', ['add', a]), a).toBe('denied');
    expect(cls('npm', ['install', 'x&calc'])).toBe('denied'); expect(cls('npm', ['install', 'x@>=1'])).toBe('denied');
  });
});
describe('LEA — jobs e caminhos', () => {
  const v = (j: Parameters<typeof validateLeaJob>[0]) => validateLeaJob(j, ROOTS);
  it('cwd precisa estar dentro das pastas do dono (UNC, .., outra unidade, ~, ADS, device path)', () => {
    for (const c of ['C:\\Windows', 'D:\\x', '\\\\srv\\share', '\\\\?\\C:\\Projetos', 'C:\\Projetos\\..\\Windows', 'C:\\Projetos\\a:stream', 'C:\\Projetos2\\app', 'C:\\Projetos\\~1', 'relativo', '', 'C:\\Projetos\\a\u0000b']) expect(v({ kind: 'dir.list', cwd: c }).ok, c).toBe(false);
    expect(v({ kind: 'dir.list', cwd }).ok).toBe(true); expect(v({ kind: 'dir.list', cwd: 'c:/projetos/App' }).ok).toBe(true);
  });
  it('arquivos: segredos, .git, node_modules, executáveis/scripts, escape de pasta e tamanho', () => {
    for (const p of ['.env', '.env.local', 'a/.env.production', 'id_rsa', 'k/server.pem', '.ssh/config', 'credentials.json', 'secrets.yml', '.npmrc', 'AppData/x', '.dev.vars', '../x', 'C:\\x', '/x', 'a//b', 'a:b']) expect(v({ kind: 'file.read', cwd, path: p }).ok, p).toBe(false);
    for (const p of ['x.ps1', 'x.BAT', 'a/b.exe', 'x.dll', 'x.vbs', 'x.lnk', '.git/hooks/pre-commit', 'node_modules/a/i.js', '.uob-backup/x']) expect(v({ kind: 'file.write', cwd, path: p, content: 'x' }).ok, p).toBe(false);
    expect(v({ kind: 'file.write', cwd, path: 'src/a.ts', content: 'x'.repeat(200_001) }).ok).toBe(false);
    expect(v({ kind: 'file.write', cwd, path: 'src/a.ts', content: 'ok' })).toMatchObject({ ok: true, cls: 'write' }); expect(v({ kind: 'file.read', cwd, path: 'src/a.ts' })).toMatchObject({ ok: true, cls: 'read' });
  });
  it('rootOk recusa unidade inteira, Windows, Program Files, Users, AppData', () => {
    for (const r of ['C:\\', 'C:', 'C:\\Windows', 'C:\\Windows\\System32', 'C:\\Program Files', 'C:\\Users', 'C:\\ProgramData', 'C:\\Users\\x\\AppData\\Local', '\\\\srv\\x', '..\\x', '']) expect(rootOk(r), r).toBe(false);
    for (const r of ['C:\\Projetos', 'D:\\dev\\apps', 'C:\\Users\\ana\\Projetos']) expect(rootOk(r), r).toBe(true);
    expect(cleanAbs('C:\\Projetos\\app')).toBe(true); expect(insideRoots('C:\\Projetos\\app', ROOTS)).toBe(true); expect(insideRoots('C:\\ProjetosX\\app', ROOTS)).toBe(false);
  });
});
describe('LEA — arquivos gerados em sincronia com a política (o PowerShell lê estes arquivos)', () => {
  it('lea/policy.json e lea/selftest.json são exatamente o que a política TypeScript produz (rode node scripts/gen-lea.mjs se falhar)', () => {
    expect(readFileSync('lea/policy.json', 'utf8')).toBe(JSON.stringify(LEA_POLICY, null, 2) + '\n');
    const t = JSON.parse(readFileSync('lea/selftest.json', 'utf8')) as { cmd: { exe: string; args: string[]; cls: string }[]; job: { job: Parameters<typeof validateLeaJob>[0]; cls: string }[] };
    for (const c of t.cmd) expect(classifyCommand(c.exe, c.args).cls, `${c.exe} ${c.args}`).toBe(c.cls);
    for (const c of t.job) { const r = validateLeaJob(c.job, ['C:\\Projetos']); expect(r.ok ? r.cls : 'denied').toBe(c.cls); }
    expect(t.cmd.length).toBeGreaterThan(50);
  });
});
