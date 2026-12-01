/** Vigia automático: detecta anomalias e SÓ ENDURECE o estado (nunca reativa — Constituição: soberania do proprietário). */
import type { SystemState } from '@uob/contracts';
import { SEVERITY } from './sovereign';

export interface WatchSignals { now: number; constitutionOk: boolean; tasks: { state: string; updatedAt: number }[] }
export interface WatchVerdict { target: SystemState; reasons: string[] }
export const WINDOW_MS = 15 * 60_000, FAIL_PAUSE = 5, FAIL_DISABLE = 15;

export function assess(s: WatchSignals): WatchVerdict {
  let target: SystemState = 'ACTIVE'; const reasons: string[] = [];
  const up = (t: SystemState, why: string) => { reasons.push(why); if (SEVERITY[t] > SEVERITY[target]) target = t; };
  if (!s.constitutionOk) up('EMERGENCY_LOCKDOWN', 'hash da Constituição não confere');
  const failed = s.tasks.filter((t) => t.state === 'failed' && s.now - t.updatedAt <= WINDOW_MS).length;
  if (failed >= FAIL_DISABLE) up('DISABLED', `${failed} tarefas falharam em 15 min`);
  else if (failed >= FAIL_PAUSE) up('PAUSED', `${failed} tarefas falharam em 15 min`);
  return { target, reasons };
}
/** Só endurece: devolve o alvo se for mais restritivo que o atual, senão null. */
export const hardenOnly = (current: SystemState, target: SystemState): SystemState | null => (SEVERITY[target] > SEVERITY[current] ? target : null);
