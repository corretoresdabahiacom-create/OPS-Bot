import { redact } from '@uob/security';

export type BrowserAction =
  | { do: 'goto'; url: string }
  | { do: 'click'; text?: string; selector?: string; confirm?: boolean }
  | { do: 'fill'; selector: string; value: string }
  | { do: 'press'; key: string }
  | { do: 'wait_text'; text: string }
  | { do: 'expect_text'; text: string }
  | { do: 'extract'; selector: string; as: string }
  | { do: 'screenshot'; name?: string };
export interface BrowserPlan { domains: string[]; actions: BrowserAction[]; session?: string }
export interface BrowserResult { status: 'ok' | 'ui_changed' | 'blocked' | 'intervention'; message?: string; title?: string; url?: string; extracts: Record<string, string>; steps: string[]; shots: { name: string; b64: string }[] }

export const BROWSER_FILE = 'browser.yml';
export const READ_ONLY_ACTIONS = ['goto', 'wait_text', 'expect_text', 'extract', 'screenshot'];
/** Cliques que aceitam termos, enviam, pagam ou apagam: só com `confirm: true` explícito e aprovação do dono. */
export const SENSITIVE = /aceit|accept|agree|concord|termos|terms|confirm|delet|exclu|remov|pag(ar|ue)|pay|buy|compr|assin|subscri|submit|enviar|send|publi|upgrade|cancel/i;
const SECRETISH_FIELD = /pass|senha|secret|token|otp|2fa|mfa|code|cvv|card|cart[aã]o|cpf|ssn|key/i;
const DOMAIN = /^(?=.{4,100}$)([a-z0-9-]+\.)+[a-z]{2,}$/;

/** Valida o plano. `readOnly` = ferramenta browser.read (sem click/fill/press). Devolve a 1ª violação ou null. */
export function validateBrowserPlan(p: { domains?: unknown; actions?: unknown }, readOnly: boolean): string | null {
  const domains = p.domains, actions = p.actions;
  if (!Array.isArray(domains) || !domains.length || domains.length > 8) return 'domains: informe de 1 a 8 domínios autorizados';
  if (!domains.every((d) => typeof d === 'string' && DOMAIN.test(d))) return 'domains: use só nomes de domínio (ex.: supabase.com), sem IP nem localhost';
  if (!Array.isArray(actions) || !actions.length || actions.length > 25) return 'actions: de 1 a 25 ações';
  const host = (u: string) => { try { const x = new URL(u); return x.protocol === 'https:' ? x.hostname : null; } catch { return null; } };
  const inScope = (h: string) => (domains as string[]).some((d) => h === d || h.endsWith(`.${d}`));
  let first = true;
  for (const [i, a] of (actions as BrowserAction[]).entries()) {
    const at = `ação ${i + 1}`;
    if (!a || typeof a !== 'object') return `${at}: inválida`;
    if (first && a.do !== 'goto') return `${at}: a primeira ação deve ser goto`; first = false;
    if (readOnly && !READ_ONLY_ACTIONS.includes(a.do)) return `${at}: "${a.do}" não é permitido em browser.read (use browser.act, que pede aprovação)`;
    switch (a.do) {
      case 'goto': { const h = host(a.url); if (!h) return `${at}: use uma URL https`; if (!inScope(h)) return `${at}: ${h} está fora dos domínios autorizados`; break; }
      case 'click': {
        if (!a.text && !a.selector) return `${at}: informe text ou selector`;
        if (SENSITIVE.test(`${a.text ?? ''} ${a.selector ?? ''}`) && a.confirm !== true) return `${at}: clique sensível ("${a.text ?? a.selector}") exige confirm:true e a sua aprovação`;
        break;
      }
      case 'fill':
        if (!a.selector || typeof a.value !== 'string' || a.value.length > 500) return `${at}: fill precisa de selector e value (até 500 car.)`;
        if (SECRETISH_FIELD.test(a.selector)) return `${at}: o bot não preenche campos de senha, token, código ou cartão`;
        if (redact(a.value) !== a.value) return `${at}: o valor parece conter um segredo`;
        break;
      case 'press': if (!/^[A-Za-z0-9+]{1,20}$/.test(String(a.key))) return `${at}: tecla inválida`; break;
      case 'wait_text': case 'expect_text': if (!String(a.text ?? '').trim() || a.text.length > 200) return `${at}: text obrigatório`; break;
      case 'extract': if (!a.selector || !/^[\w-]{1,30}$/.test(String(a.as))) return `${at}: extract precisa de selector e as`; break;
      case 'screenshot': break;
      default: return `${at}: ação desconhecida`;
    }
  }
  return null;
}
export const describePlan = (p: BrowserPlan) => `[${p.domains.join(', ')}] ` + p.actions.map((a) => a.do === 'goto' ? `goto ${a.url}` : a.do === 'click' ? `click "${a.text ?? a.selector}"` : a.do === 'fill' ? `fill ${a.selector}` : a.do).join(' → ').slice(0, 300);

/** Interface independente de provedor para automação visual. */
export interface BrowserProvider {
  start(jobId: string, plan: BrowserPlan, session?: { ticket: string; server: string }): Promise<void>;
  status(jobId: string): Promise<{ state: 'absent' } | { state: 'running' } | { state: 'done'; conclusion: string; url: string }>;
  result(jobId: string): Promise<{ result: BrowserResult | null; tail: string }>;
}
const tag = (id: string) => id.replace(/[^\w-]/g, '').slice(0, 60);

/** Navegador = Playwright em VM efêmera do GitHub Actions: contexto novo (sem cookies), sem segredos, destruída ao fim. */
export class GitHubBrowser implements BrowserProvider {
  constructor(private token: string, private repo: string, private f: typeof fetch = fetch) {}
  private req(path: string, init: RequestInit = {}) {
    return this.f(`https://api.github.com/repos/${this.repo}${path}`, { ...init, headers: { authorization: `Bearer ${this.token}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'content-type': 'application/json', 'user-agent': 'uob' } });
  }
  async start(jobId: string, plan: BrowserPlan, session?: { ticket: string; server: string }) {
    const r = await this.req(`/actions/workflows/${BROWSER_FILE}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main', inputs: { job_id: tag(jobId), plan: btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify({ domains: plan.domains, actions: plan.actions })))), ...(session ? { ticket: session.ticket, server: session.server } : {}) } }) });
    if (r.status === 404) throw new Error(`O repositório ${this.repo} ainda não tem o navegador (.github/workflows/browser.yml na main). Use github.runner.install e faça o merge do PR.`);
    if (r.status === 403) throw new Error('Token do GitHub sem permissão "Actions: Read and write".');
    if (!r.ok) throw new Error(`Não consegui iniciar o navegador (${r.status}).`);
  }
  private async find(jobId: string) {
    const r = await this.req(`/actions/workflows/${BROWSER_FILE}/runs?event=workflow_dispatch&per_page=20`);
    if (!r.ok) throw new Error(`GitHub ${r.status} ao consultar o navegador.`);
    return ((await r.json()) as { workflow_runs: { id: number; status: string; conclusion: string | null; html_url: string; display_title: string }[] }).workflow_runs.find((x) => x.display_title === `browser ${tag(jobId)}`) ?? null;
  }
  async status(jobId: string) {
    const run = await this.find(jobId);
    if (!run) return { state: 'absent' as const };
    return run.status === 'completed' ? { state: 'done' as const, conclusion: run.conclusion ?? 'unknown', url: run.html_url } : { state: 'running' as const };
  }
  async result(jobId: string) {
    const run = await this.find(jobId);
    const jobs = run ? await this.req(`/actions/runs/${run.id}/jobs`) : null;
    const first = jobs?.ok ? ((await jobs.json()) as { jobs: { id: number }[] }).jobs[0] : null;
    const l = first ? await this.req(`/actions/jobs/${first.id}/logs`) : null;
    const text = l?.ok ? await l.text() : '';
    return parseBrowserLog(text);
  }
}
/** Lê os marcadores que o script do navegador imprime no log. */
export function parseBrowserLog(text: string): { result: BrowserResult | null; tail: string } {
  const lines = text.split('\n').map((l) => l.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z /, ''));
  const res = lines.find((l) => l.startsWith('::UOB-RESULT::'));
  let result: BrowserResult | null = null;
  if (res) { try { result = JSON.parse(res.slice('::UOB-RESULT::'.length)) as BrowserResult; } catch { /* log truncado */ } }
  if (result) result.shots = lines.filter((l) => l.startsWith('::UOB-SHOT::')).slice(0, 3).map((l) => { const [, name = 'tela', b64 = ''] = l.split('::').slice(1); return { name: name.slice(0, 40), b64 }; }).filter((s) => /^[A-Za-z0-9+/=]+$/.test(s.b64) && s.b64.length < 400_000);
  return { result, tail: redact(lines.filter((l) => !l.startsWith('::UOB-')).join('\n')).slice(-1200) };
}
