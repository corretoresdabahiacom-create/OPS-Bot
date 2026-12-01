// Gera lea/policy.json (lido pelo LEA em PowerShell) a partir da MESMA política TypeScript, e embute lea.ps1 + policy no Worker.
import { build } from 'esbuild';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
const out = await build({ entryPoints: ['packages/security/src/lea.ts'], bundle: true, format: 'esm', write: false, platform: 'neutral' });
const mod = await import('data:text/javascript;base64,' + Buffer.from(out.outputFiles[0].text).toString('base64'));
mkdirSync('lea', { recursive: true });
const policy = JSON.stringify(mod.LEA_POLICY, null, 2) + '\n';
writeFileSync('lea/policy.json', policy);
const R = 'C:\\Projetos', CWD = 'C:\\Projetos\\app';
const cmds = [['git', ['status']], ['git', ['status', '-s']], ['git', ['diff', '--stat', 'src/a.ts']], ['git', ['log', '--oneline', '-n', '5']], ['git', ['log', '--max-count=3']], ['git', ['show', 'HEAD']], ['git', ['branch']], ['git', ['branch', '--show-current']], ['git', ['branch', 'feat/x']],
  ['git', ['add', '.']], ['git', ['add', '.env']], ['git', ['commit', '-m', 'fix: a; b | c']], ['git', ['commit', '-m']], ['git', ['checkout', '-b', 'feat/y']], ['git', ['push']], ['git', ['push', '--force']], ['git', ['reset', '--hard']], ['git', ['clean', '-fd']], ['git', ['config', 'user.name', 'x']], ['git', ['-c', 'core.sshCommand=x', 'status']], ['git', ['fetch', '--prune']], ['git', ['pull', '--ff-only']], ['git', ['stash', 'list']],
  ['npm', ['ci']], ['npm', ['ci', '--ignore-scripts']], ['npm', ['install', 'left-pad']], ['npm', ['install', '-g', 'x']], ['npm', ['install', 'a@^1.0.0']], ['npm', ['test']], ['npm', ['run', 'build']], ['npm', ['run', 'deploy']], ['npm', ['run', 'build', '--', '--x']], ['npm', ['publish']], ['npm', ['ls', '--depth=0']], ['npm', ['audit', '--json']], ['npm', ['exec', 'x']], ['npm.cmd', ['ci']],
  ['npx', ['--no-install', 'tsc', '--noEmit']], ['npx', ['tsc']], ['npx', ['--no-install', 'cowsay']], ['npx', ['--no-install', 'vitest', 'run']], ['node', ['index.js']], ['node', ['-e', 'x']], ['node', ['../x.js']], ['node', ['--version']],
  ['python', ['-m', 'pytest', '-q']], ['python', ['-c', 'x']], ['py', ['--version']], ['dotnet', ['build', '-c', 'Release']], ['dotnet', ['test']], ['dotnet', ['publish']],
  ['powershell', ['-Command', 'x']], ['curl', ['http://x']], ['cmd', ['/c', 'dir']], ['rm', ['-rf', '.']], ['C:/Windows/System32/git.exe', ['status']]];
const jobs = [{ kind: 'file.read', cwd: CWD, path: 'src/a.ts' }, { kind: 'file.read', cwd: CWD, path: '.env' }, { kind: 'file.read', cwd: CWD, path: '..\\x' }, { kind: 'file.read', cwd: CWD, path: 'C:\\x' }, { kind: 'file.read', cwd: CWD, path: 'a/id_rsa' },
  { kind: 'file.write', cwd: CWD, path: 'src/a.ts', content: 'ok' }, { kind: 'file.write', cwd: CWD, path: 'run.ps1', content: 'x' }, { kind: 'file.write', cwd: CWD, path: '.git/config', content: 'x' }, { kind: 'file.write', cwd: CWD, path: 'node_modules/x.js', content: 'x' }, { kind: 'file.write', cwd: CWD, path: 'README', content: 'ok' },
  { kind: 'dir.list', cwd: CWD }, { kind: 'dir.list', cwd: CWD, path: 'src' }, { kind: 'dir.list', cwd: CWD, path: '.ssh' },
  { kind: 'cmd', cwd: 'C:\\Windows', exe: 'git', args: ['status'] }, { kind: 'cmd', cwd: 'D:\\x', exe: 'git', args: ['status'] }, { kind: 'cmd', cwd: '\\\\srv\\share', exe: 'git', args: ['status'] }, { kind: 'cmd', cwd: 'C:\\Projetos\\..\\Windows', exe: 'git', args: ['status'] }, { kind: 'cmd', cwd: CWD, exe: 'git', args: ['status; rm x'] }, { kind: 'cmd', cwd: CWD, exe: 'git', args: ['status'] }];
const selftest = { roots: [R], cmd: cmds.map(([exe, args]) => ({ exe, args, cls: mod.classifyCommand(exe, args).cls })), job: jobs.map((job) => { const v = mod.validateLeaJob(job, [R]); return { job, cls: v.ok ? v.cls : 'denied' }; }) };
writeFileSync('lea/selftest.json', JSON.stringify(selftest, null, 2) + '\n');
const script = readFileSync('lea/lea.ps1', 'utf8');
const sha = (t) => createHash('sha256').update(t).digest('hex');
writeFileSync('apps/api/src/lea-files.ts', `// GERADO por scripts/gen-lea.mjs — não edite. Fontes: lea/lea.ps1 e packages/security/src/lea.ts\nexport const LEA_SCRIPT = ${JSON.stringify(script)};\nexport const LEA_POLICY_JSON = ${JSON.stringify(policy)};\nexport const LEA_SCRIPT_SHA = '${sha(script)}';\nexport const LEA_POLICY_SHA = '${sha(policy)}';\n`);
console.log('LEA gerado: policy', sha(policy).slice(0, 12), 'script', sha(script).slice(0, 12));
