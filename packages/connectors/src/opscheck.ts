import { redact } from '@uob/security';

/** Verificação de cada app (ops-check.yml): 3 etapas isoladas — código sem segredos → prévia na Cloudflare → navegador na prévia. */
export const OPS_CHECK_FILE = 'ops-check.yml';
type F = typeof fetch;
export interface CheckProblem { sev: 'erro' | 'aviso'; kind: string; file: string; msg: string; line?: number }
export interface CheckTest { name: string; ok: boolean; error: string }
export interface CheckReport {
  static?: { files: number; problems: CheckProblem[] };
  preview?: string;
  smoke?: { url: string; ok: boolean; errors: string[]; title: string; tests: CheckTest[] };
  shots: { name: string; b64: string }[];
}
export interface CheckRun { id: number; status: string; conclusion: string | null; url: string; createdAt: number }

/** Lê as linhas ::UOB-*:: do log. O GitHub também imprime o texto do script; por isso cada marcador exige o formato do valor real. */
export function parseOpsCheck(log: string): CheckReport {
  const out: CheckReport = { shots: [] };
  for (const raw of log.split('\n')) {
    const line = raw.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /, '').trim();
    let m = line.match(/^::UOB-STATIC::(\{.*\})$/);
    if (m) { try { const j = JSON.parse(m[1]!); out.static = { files: Number(j.files) || 0, problems: (Array.isArray(j.problems) ? j.problems : []).slice(0, 30).map(cleanProblem) }; } catch { /* linha incompleta */ } continue; }
    m = line.match(/^::UOB-PREVIEW::(https:\/\/[a-z0-9.-]+\.workers\.dev)\/?$/);
    if (m) { out.preview = m[1]; continue; }
    m = line.match(/^::UOB-SMOKE::(\{.*\})$/);
    if (m) {
      try {
        const j = JSON.parse(m[1]!);
        out.smoke = { url: String(j.url ?? ''), ok: j.ok === true, title: redact(String(j.title ?? '')).slice(0, 120), errors: (Array.isArray(j.errors) ? j.errors : []).slice(0, 20).map((e: unknown) => redact(String(e)).slice(0, 300)), tests: (Array.isArray(j.tests) ? j.tests : []).slice(0, 10).map((t: Record<string, unknown>) => ({ name: String(t.name ?? '').slice(0, 80), ok: t.ok === true, error: redact(String(t.error ?? '')).slice(0, 300) })) };
      } catch { /* linha incompleta */ }
      continue;
    }
    m = line.match(/^::UOB-SHOT::([\w-]{1,40})::([A-Za-z0-9+/=]{200,})$/);
    if (m && out.shots.length < 3) out.shots.push({ name: m[1]!, b64: m[2]! });
  }
  return out;
}
const cleanProblem = (p: Record<string, unknown>): CheckProblem => ({ sev: p.sev === 'erro' ? 'erro' : 'aviso', kind: String(p.kind ?? '').slice(0, 30), file: String(p.file ?? '').slice(0, 200), msg: redact(String(p.msg ?? '')).slice(0, 300), ...(Number(p.line) > 0 ? { line: Number(p.line) } : {}) });

/** Resumo curto (para o dono e para a IA que corrige): só erros, nunca segredos. */
export function checkProblems(r: CheckReport, tail = ''): string[] {
  const out: string[] = [];
  for (const p of r.static?.problems ?? []) if (p.sev === 'erro') out.push(`[${p.kind}] ${p.file}${p.line ? `:${p.line}` : ''} — ${p.msg}`);
  if (r.smoke) { for (const e of r.smoke.errors) out.push(`[navegador] ${e}`); for (const t of r.smoke.tests) if (!t.ok) out.push(`[teste ${t.name}] ${t.error}`); }
  if (!out.length && tail) out.push(`[log] ${redact(tail).slice(-900)}`);
  return out.slice(0, 25);
}

export class OpsCheck {
  constructor(private token: string, private repo: string, private f: F = fetch) {}
  private req(path: string, init: RequestInit = {}) {
    return this.f(`https://api.github.com/repos/${this.repo}${path}`, { ...init, headers: { authorization: `Bearer ${this.token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'content-type': 'application/json', 'user-agent': 'uob' } });
  }
  /** O workflow precisa estar na branch padrão (regra do workflow_dispatch); a branch verificada vai no input "ref". */
  async start(tag: string, defaultBranch: string, ref: string, worker: string) {
    const r = await this.req(`/actions/workflows/${OPS_CHECK_FILE}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: defaultBranch, inputs: { job_id: tag, ref, worker } }) });
    if (r.status === 404) throw new Error(`O repositório ainda não tem a verificação (.github/workflows/${OPS_CHECK_FILE} na branch ${defaultBranch}). Rode project.pipeline antes.`);
    if (r.status === 403) throw new Error('Token do GitHub sem permissão "Actions: Read and write".');
    if (!r.ok) throw new Error(`Não consegui iniciar a verificação (${r.status}).`);
  }
  async find(tag: string): Promise<CheckRun | null> {
    const r = await this.req(`/actions/workflows/${OPS_CHECK_FILE}/runs?event=workflow_dispatch&per_page=30`);
    if (r.status === 404) return null;
    if (!r.ok) throw new Error(`GitHub ${r.status} ao consultar a verificação.`);
    const runs = ((await r.json()) as { workflow_runs: { id: number; status: string; conclusion: string | null; html_url: string; display_title: string; created_at: string }[] }).workflow_runs;
    const x = runs.find((w) => w.display_title === `ops-check ${tag}`);
    return x ? { id: x.id, status: x.status, conclusion: x.conclusion, url: x.html_url, createdAt: Date.parse(x.created_at) } : null;
  }
  /** Junta o log das 3 etapas (o da etapa do navegador inteiro: traz a captura de tela). */
  async report(run: CheckRun): Promise<{ report: CheckReport; tail: string; failedJob: string | null }> {
    const j = await this.req(`/actions/runs/${run.id}/jobs`);
    const jobs = j.ok ? ((await j.json()) as { jobs: { id: number; name: string; conclusion: string | null }[] }).jobs : [];
    let all = ''; let tail = ''; let failedJob: string | null = null;
    for (const job of jobs) {
      if (job.conclusion === 'skipped') continue;
      const l = await this.req(`/actions/jobs/${job.id}/logs`); if (!l.ok) continue;
      const text = (await l.text()).replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /gm, '');
      all += `\n${text}`;
      if (job.conclusion === 'failure' && !failedJob) { failedJob = job.name; tail = redact(text.replace(/^::UOB-SHOT::.*$/gm, '')).slice(-1500); }
    }
    return { report: parseOpsCheck(all), tail, failedJob };
  }
}
