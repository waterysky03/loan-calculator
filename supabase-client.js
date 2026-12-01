import {createClient} from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

export const auth = createClient(
  'https://stxbcbcxgqbgiwqkaeni.supabase.co',
  'sb_publishable_oS1ZaUaHspJTSCL3qCDa6g_NdoWs-e-',
  {auth: {persistSession: true, autoRefreshToken: true}}
);
