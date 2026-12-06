const envUrl = import.meta.env?.VITE_SUPABASE_URL || '';
const envAnonKey = import.meta.env?.VITE_SUPABASE_ANON_KEY || '';

export const getSupabaseConfig = () => {
  const customUrl = localStorage.getItem('ltp_custom_supabase_url');
  const customKey = localStorage.getItem('ltp_custom_supabase_anon_key');

  const url = customUrl || envUrl || '';
  const anonKey = customKey || envAnonKey || '';

  return {
    url: url.trim(),
    anonKey: anonKey.trim(),
    isConfigured: Boolean(url && anonKey && url.startsWith('http') && !url.includes('placeholder'))
  };
};

export const saveSupabaseConfig = (url, anonKey) => {
  if (url && anonKey) {
    localStorage.setItem('ltp_custom_supabase_url', url.trim());
    localStorage.setItem('ltp_custom_supabase_anon_key', anonKey.trim());
    window.location.reload();
  }
};

export const clearCustomSupabaseConfig = () => {
  localStorage.removeItem('ltp_custom_supabase_url');
  localStorage.removeItem('ltp_custom_supabase_anon_key');
  window.location.reload();
};

let cachedSupabaseClient = null;
let supabaseInitPromise = null;

/**
 * Lazily loads @supabase/supabase-js (~222 KB) only when Supabase is actually configured,
 * keeping initial startup bundle lightweight on MongoDB Atlas deployments.
 */
export const getSupabaseClient = async () => {
  const config = getSupabaseConfig();
  if (!config.isConfigured) return null;
  if (cachedSupabaseClient) return cachedSupabaseClient;
  if (!supabaseInitPromise) {
    supabaseInitPromise = import('@supabase/supabase-js')
      .then(({ createClient }) => {
        cachedSupabaseClient = createClient(config.url, config.anonKey, {
          auth: {
            persistSession: true,
            autoRefreshToken: true,
            detectSessionInUrl: true,
          },
          realtime: {
            params: {
              eventsPerSecond: 10
            }
          }
        });
        return cachedSupabaseClient;
      })
      .catch((err) => {
        supabaseInitPromise = null;
        throw err;
      });
  }
  return supabaseInitPromise;
};
