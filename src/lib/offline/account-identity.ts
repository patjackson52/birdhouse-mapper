import { experimentalCookieName, isExperimentalOrigin } from '../experimental-sites';

export const EXPERIMENTAL_SITE = 'https://fairbanks-eagle-performance.patjackson52.workers.dev';
const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;

export function accountIsolationEnabled(): boolean {
  return typeof window !== 'undefined' && isExperimentalOrigin(window.location.origin);
}

function decode(value: string): string {
  const bytes = Uint8Array.from(atob(value.replace(/-/g,'+').replace(/_/g,'/')), c => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

/** Identifier only: authority additionally requires the matching server-validated saved grant. */
export async function currentOfflineIdentity(): Promise<{ subject:string; fingerprint:string } | null> {
  if (!accountIsolationEnabled()) return null;
  try {
    const cookieName = experimentalCookieName(window.location.origin);
    if (!cookieName) return null;
    const cookies = new Map<string,string>();
    for (const pair of document.cookie.split(';')) {
      const index = pair.indexOf('=');
      if (index < 0) continue;
      const name = pair.slice(0,index).trim();
      if (cookies.has(name)) return null;
      cookies.set(name,decodeURIComponent(pair.slice(index+1).trim()));
    }
    let value = cookies.get(cookieName);
    if (!value) {
      const chunks: string[] = [];
      for (let i=0;i<12;i++) {
        const part = cookies.get(cookieName+'.'+i);
        if (part === undefined) break;
        chunks.push(part);
      }
      value = chunks.join('');
    }
    if (!value || value.length > 60000) return null;
    const session: unknown = JSON.parse(value.startsWith('base64-') ? decode(value.slice(7)) : value);
    if (!session || typeof session !== 'object' || !('access_token' in session) || typeof session.access_token !== 'string') return null;
    const token = session.access_token;
    const claims: unknown = JSON.parse(decode(token.split('.')[1]));
    if (!claims || typeof claims !== 'object' || !('sub' in claims) ||
        typeof claims.sub !== 'string' || !UUID.test(claims.sub)) return null;
    const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token));
    return {subject:claims.sub,fingerprint:Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('')};
  } catch { return null; }
}

export function announceOfflineIdentityChange() {
  if (!accountIsolationEnabled()) return;
  try { localStorage.setItem('fairbanks-offline-account-event',String(Date.now())); } catch { /* no persistence */ }
  try { const channel = new BroadcastChannel('fairbanks-offline-capability'); channel.postMessage('changed'); channel.close(); } catch { /* unavailable */ }
}
