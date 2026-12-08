const KEY = 'worksTracker.supabase.config.v1'; // نفس المفتاح القديم ليبقى الاتصال محفوظاً
const MODE_KEY = 'worksTracker.mode.v2';
const WS_KEY = 'worksTracker.workspace.';

export interface CloudConfig {
  url: string;
  key: string;
}

export function loadConfig(): CloudConfig | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (saved?.url && saved?.key) return saved;
  } catch { /* تجاهل */ }
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_KEY as string | undefined;
  return url && key ? { url, key } : null;
}

export function saveConfig(c: CloudConfig): void {
  localStorage.setItem(KEY, JSON.stringify(c));
}

export function validateConfig(url: string, key: string): string | null {
  if (!/^https:\/\/[^/]+\.supabase\.co$/.test(url)) return 'رابط المشروع يجب أن يكون بالشكل https://xxxx.supabase.co';
  if (!key.startsWith('sb_publishable_') && !key.startsWith('eyJ')) return 'استخدم المفتاح العام (Publishable key) فقط.';
  return null;
}

export const getMode = (): 'local' | 'cloud' => (localStorage.getItem(MODE_KEY) === 'cloud' ? 'cloud' : 'local');
export const setMode = (m: 'local' | 'cloud'): void => localStorage.setItem(MODE_KEY, m);
export const getWorkspace = (uid: string): string | null => localStorage.getItem(WS_KEY + uid);
export const setWorkspace = (uid: string, id: string): void => localStorage.setItem(WS_KEY + uid, id);
