import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { SystemState } from '@uob/contracts';
import { configured, sb } from './supabase';
import Auth from './Auth';
import { Console } from './App';

const Screen = ({ children }: { children: React.ReactNode }) => (
  <div className="min-h-screen grid-bg scan grid place-items-center p-6"><div className="glass rounded-2xl p-8 max-w-md font-mono text-sm text-slate-300">{children}</div></div>
);

export default function Root() {
  const [session, setSession] = useState<Session | null>(null);
  const [boot, setBoot] = useState<{ orgId: string; state: SystemState } | null>(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!session) return;
    void (async () => {
      const { data: orgs, error } = await sb.from('organizations').select('id').limit(1);
      if (error) return setErr(error.message);
      let orgId = orgs?.[0]?.id as string | undefined;
      if (!orgId) {
        const r = await sb.rpc('create_organization', { org_name: 'OPS Bot' });
        if (r.error) return setErr(r.error.message);
        orgId = r.data as string;
      }
      const { data: st, error: e2 } = await sb.from('system_state').select('state').eq('org_id', orgId).single();
      if (e2) return setErr(e2.message);
      setBoot({ orgId, state: st.state as SystemState });
    })();
  }, [session]);

  if (!configured) return <Screen>Defina <b>VITE_SUPABASE_URL</b> e <b>VITE_SUPABASE_PUBLISHABLE_KEY</b> em <code>apps/web/.env.local</code> (veja .env.example).</Screen>;
  if (!session) return <Auth onReady={setSession} />;
  if (err) return <Screen><p className="text-alert">✕ {err}</p><p className="text-xs text-slate-500 mt-3">Se for “relation does not exist”, as migrations 0001–0003 ainda não foram aplicadas.</p></Screen>;
  if (!boot) return <Screen>Carregando organização…</Screen>;
  return <Console orgId={boot.orgId} userId={session.user.id} initialState={boot.state} onSignOut={async () => { await sb.auth.signOut(); setSession(null); setBoot(null); }} />;
}
