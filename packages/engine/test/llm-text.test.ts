import { describe, expect, it } from 'vitest';
import { askWorkersAi, asText, extractJson } from '@uob/connectors';

describe('respostas de IA que não vêm como texto', () => {
  it('asText normaliza string, lista de partes, objeto e vazio', () => {
    expect(asText('a')).toBe('a');
    expect(asText([{ type: 'text', text: 'a' }, { type: 'text', text: 'b' }])).toBe('ab');
    expect(asText({ reply: 'oi', plan: null })).toBe('{"reply":"oi","plan":null}');
    expect(asText(undefined)).toBe('');
  });
  it('Workers AI que devolve o JSON já interpretado (objeto) não quebra com "text.slice is not a function"', async () => {
    const ai = { run: async () => ({ response: { reply: 'ok', plan: { title: 't', steps: [] } } }) };
    const text = await askWorkersAi(ai, 'm', 's', [{ role: 'user', content: 'x' }]);
    expect(typeof text).toBe('string');
    expect(extractJson(text)).toEqual({ reply: 'ok', plan: { title: 't', steps: [] } });
  });
  it('extractJson aceita objeto/lista direto, sem lançar TypeError', () => {
    expect(extractJson({ reply: 'a' })).toEqual({ reply: 'a' });
    expect(extractJson([{ text: '{"reply":"b"}' }])).toEqual({ reply: 'b' });
  });
});
