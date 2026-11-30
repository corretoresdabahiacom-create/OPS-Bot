import { createClient } from '@supabase/supabase-js';
const env = (import.meta as unknown as { env: Record<string, string | undefined> }).env;
export const configured = Boolean(env.VITE_SUPABASE_URL && env.VITE_SUPABASE_PUBLISHABLE_KEY);
// Somente a chave publishable (pública). A proteção real está nas políticas RLS.
export const sb = createClient(env.VITE_SUPABASE_URL ?? 'http://invalid.local', env.VITE_SUPABASE_PUBLISHABLE_KEY ?? 'missing', { auth: { persistSession: true, autoRefreshToken: true } });
