import type { Operation, PolicyRule, AutonomyMode } from '@uob/contracts';
import { evaluate, validateCommand, redact } from '@uob/security';

interface Env { ENVIRONMENT: string; CONSTITUTION_HASH?: string }
const MAX_BODY = 32_000;
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', 'x-content-type-options': 'nosniff', 'access-control-allow-origin': '*' } });

async function body<T>(req: Request): Promise<T> {
  const text = await req.text();
  if (text.length > MAX_BODY) throw new Error('payload grande demais');
  return JSON.parse(text) as T;
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (req.method === 'OPTIONS') return new Response(null, { headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'GET,POST' } });
    try {
      if (pathname === '/health') return json({ status: 'ok', env: env.ENVIRONMENT, constitutionConfigured: Boolean(env.CONSTITUTION_HASH), at: new Date().toISOString() });
      // Avaliação pura (sem efeitos colaterais). O ator é sempre tratado como agente: elevação impossível via API.
      if (pathname === '/api/policy/evaluate' && req.method === 'POST') {
        const b = await body<{ op: Operation; rules: PolicyRule[]; mode: AutonomyMode }>(req);
        return json(evaluate(b.op, { actor: { id: 'api', kind: 'agent' }, state: 'ACTIVE', mode: b.mode, rules: b.rules ?? [] }));
      }
      if (pathname === '/api/lea/validate' && req.method === 'POST') return json(validateCommand(await body(req)));
      // Mutações de estado soberano exigem Supabase Auth + MFA (Fase 2b). Até lá, recusadas.
      if (pathname.startsWith('/api/system/')) return json({ error: 'Controle soberano requer autenticação do proprietário (pendente: Fase 2b).' }, 501);
      return json({ error: 'not_found' }, 404);
    } catch (e) {
      return json({ error: redact(String((e as Error).message)) }, 400);
    }
  },
};
