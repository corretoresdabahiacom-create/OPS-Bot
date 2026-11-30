import { redact } from '@uob/security';

export type Recipe = 'install' | 'test' | 'build' | 'typecheck' | 'script';
export const RECIPES: Recipe[] = ['install', 'test', 'build', 'typecheck', 'script'];
export interface RunnerJob { id: string; repo: string; recipe: Recipe; script?: string; ref: string }
export type RunnerStatus = { state: 'absent' } | { state: 'running'; url: string } | { state: 'done'; conclusion: string; url: string };

/** Interface independente de provedor (GitHub Actions hoje; Cloudflare Containers ou outro amanhã). */
export interface RunnerProvider {
  start(job: RunnerJob): Promise<void>;
  status(job: RunnerJob): Promise<RunnerStatus>;
  /** Últimas linhas do log, já sem segredos. */
  logs(job: RunnerJob): Promise<string>;
}
export const jobTag = (key: string) => key.replace(/[^\w-]/g, '').slice(0, 60);
export const RUNNER_FILE = 'runner.yml';

/** Runner = GitHub Actions: VM nova por tarefa, sem segredos, token read-only, timeout de 15 min, destruída ao terminar. */
export class GitHubActionsRunner implements RunnerProvider {
  constructor(private token: string, private f: typeof fetch = fetch) {}
  private req(path: string, init: RequestInit = {}) {
    return this.f(`https://api.github.com${path}`, { ...init, headers: { authorization: `Bearer ${this.token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'content-type': 'application/json', 'user-agent': 'uob' } });
  }
  async start(j: RunnerJob) {
    const r = await this.req(`/repos/${j.repo}/actions/workflows/${RUNNER_FILE}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main', inputs: { job_id: jobTag(j.id), recipe: j.recipe, script: j.script ?? '', ref: j.ref } }) });
    if (r.status === 404) throw new Error(`O repositório ${j.repo} ainda não tem o runner (.github/workflows/runner.yml na main). Use a ferramenta github.runner.install e faça o merge do PR.`);
    if (r.status === 403) throw new Error('Token do GitHub sem permissão "Actions: Read and write".');
    if (!r.ok) throw new Error(`Não consegui iniciar o runner (${r.status}).`);
  }
  private async find(j: RunnerJob) {
    const r = await this.req(`/repos/${j.repo}/actions/workflows/${RUNNER_FILE}/runs?event=workflow_dispatch&per_page=20`);
    if (!r.ok) throw new Error(`GitHub ${r.status} ao consultar o runner.`);
    const runs = ((await r.json()) as { workflow_runs: { id: number; status: string; conclusion: string | null; html_url: string; display_title: string }[] }).workflow_runs;
    return runs.find((x) => x.display_title === `runner ${jobTag(j.id)}`) ?? null;
  }
  async status(j: RunnerJob): Promise<RunnerStatus> {
    const run = await this.find(j);
    if (!run) return { state: 'absent' };
    return run.status === 'completed' ? { state: 'done', conclusion: run.conclusion ?? 'unknown', url: run.html_url } : { state: 'running', url: run.html_url };
  }
  async logs(j: RunnerJob): Promise<string> {
    const run = await this.find(j);
    if (!run) return '';
    const jobs = await this.req(`/repos/${j.repo}/actions/runs/${run.id}/jobs`);
    const first = jobs.ok ? ((await jobs.json()) as { jobs: { id: number }[] }).jobs[0] : null;
    if (!first) return '';
    const l = await this.req(`/repos/${j.repo}/actions/jobs/${first.id}/logs`);
    if (!l.ok) return '';
    return redact((await l.text()).replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /gm, '')).slice(-3500);
  }
}
