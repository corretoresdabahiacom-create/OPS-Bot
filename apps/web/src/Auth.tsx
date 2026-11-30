import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { sb } from './supabase';

type Step = 'loading' | 'login' | 'enroll' | 'challenge';

export default function Auth({ onReady }: { onReady: (s: Session) => void }) {
  const [step, setStep] = useState<Step>('loading');
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [qr, setQr] = useState('');
  const [secret, setSecret] = useState('');
  const [factorId, setFactorId] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const route = async () => {
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return setStep('login');
    const { data: aal } = await sb.auth.mfa.getAuthenticatorAssuranceLevel();
    if (aal?.currentLevel === 'aal2') return onReady(session);
    const { data: f } = await sb.auth.mfa.listFactors();
    const verified = f?.totp?.[0]; // somente fatores já verificados
    if (verified) { setFactorId(verified.id); return setStep('challenge'); }
    for (const u of f?.all ?? []) if (u.status === 'unverified') await sb.auth.mfa.unenroll({ factorId: u.id });
    const { data, error } = await sb.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'OPS Bot' });
    if (error || !data) { setMsg({ ok: false, text: error?.message ?? 'Falha ao iniciar o MFA.' }); return setStep('login'); }
    setFactorId(data.id); setQr(data.totp.qr_code); setSecret(data.totp.secret); setStep('enroll');
  };
  useEffect(() => { void route(); }, []);

  const submit = async () => {
    setBusy(true); setMsg(null);
    const r = mode === 'login' ? await sb.auth.signInWithPassword({ email, password }) : await sb.auth.signUp({ email, password });
    setBusy(false);
    if (r.error) return setMsg({ ok: false, text: r.error.message });
    if (mode === 'signup' && !r.data.session) return setMsg({ ok: true, text: 'Conta criada. Confirme o e-mail e depois entre.' });
    await route();
  };
  const verify = async () => {
    setBusy(true); setMsg(null);
    const { error } = await sb.auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\s/g, '') });
    setBusy(false);
    if (error) return setMsg({ ok: false, text: error.message });
    setCode(''); await route();
  };

  return (
    <div className="min-h-screen grid-bg scan grid place-items-center p-6">
      <div className="glass rounded-2xl p-8 w-full max-w-md sweep">
        <div className="text-center mb-8">
          <div className="font-display text-2xl font-black tracking-widest text-neon glow">UNIVERSAL</div>
          <div className="font-display text-xs tracking-[.5em] text-plasma">OPS · BOT</div>
        </div>
        {step === 'loading' && <p className="font-mono text-sm text-slate-500 text-center">Verificando sessão…</p>}
        {step === 'login' && (
          <div className="space-y-3 text-xs font-mono">
            <div className="font-display text-[10px] tracking-[.3em] text-neon/80 mb-2">{mode === 'login' ? 'ACESSO DO PROPRIETÁRIO' : 'CRIAR CONTA'}</div>
            <label className="flex flex-col gap-1">E-mail<input type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
            <label className="flex flex-col gap-1">Senha<input type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && email && password && submit()} /></label>
            <button disabled={busy || !email || password.length < 8} onClick={submit} className="w-full py-3 rounded-lg border border-neon/40 text-neon font-display tracking-widest hover:bg-neon/10 disabled:opacity-30">{mode === 'login' ? 'ENTRAR' : 'CRIAR'}</button>
            <button onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setMsg(null); }} className="w-full text-slate-500 hover:text-neon">{mode === 'login' ? 'Primeiro acesso? Criar conta' : 'Já tenho conta'}</button>
            <p className="text-[11px] text-slate-600">Senha com 8+ caracteres. Em seguida, o MFA (app autenticador) é obrigatório.</p>
          </div>
        )}
        {step === 'enroll' && (
          <div className="space-y-3 text-xs font-mono">
            <div className="font-display text-[10px] tracking-[.3em] text-neon/80">ATIVAR MFA</div>
            <p className="text-slate-400">Escaneie com Google Authenticator, Authy ou 1Password e digite o código de 6 dígitos.</p>
            <img src={qr} alt="QR code MFA" className="mx-auto bg-white rounded-lg p-2 w-44 h-44" />
            <p className="text-[11px] text-slate-500 break-all text-center">Sem câmera? Chave manual: <span className="text-neon">{secret}</span></p>
            <input inputMode="numeric" maxLength={7} placeholder="000000" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && verify()} className="w-full text-center tracking-[.5em] text-lg" />
            <button disabled={busy || code.replace(/\s/g, '').length < 6} onClick={verify} className="w-full py-3 rounded-lg border border-plasma/40 text-plasma font-display tracking-widest hover:bg-plasma/10 disabled:opacity-30">CONFIRMAR</button>
          </div>
        )}
        {step === 'challenge' && (
          <div className="space-y-3 text-xs font-mono">
            <div className="font-display text-[10px] tracking-[.3em] text-neon/80">VERIFICAÇÃO EM DUAS ETAPAS</div>
            <input autoFocus inputMode="numeric" maxLength={7} placeholder="000000" value={code} onChange={(e) => setCode(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && verify()} className="w-full text-center tracking-[.5em] text-lg" />
            <button disabled={busy || code.replace(/\s/g, '').length < 6} onClick={verify} className="w-full py-3 rounded-lg border border-plasma/40 text-plasma font-display tracking-widest hover:bg-plasma/10 disabled:opacity-30">VERIFICAR</button>
          </div>
        )}
        {msg && <p className={`mt-4 font-mono text-xs ${msg.ok ? 'text-acid' : 'text-alert'}`}>{msg.ok ? '✓' : '✕'} {msg.text}</p>}
        {step !== 'login' && step !== 'loading' && <button onClick={async () => { await sb.auth.signOut(); setStep('login'); setMsg(null); }} className="mt-5 w-full text-[11px] font-mono text-slate-600 hover:text-alert">Sair</button>}
      </div>
    </div>
  );
}
