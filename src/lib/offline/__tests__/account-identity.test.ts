// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { accountIsolationEnabled, currentOfflineIdentity } from '../account-identity';

const origin = 'https://fairbanks-eagle-update-cache.patjackson52.workers.dev';
const cookie = 'sb-fairbanks-compat-cache-89400879355-auth-token';
const subject = '00000000-0000-0000-0000-000000000123';
const token = ['fixture', Buffer.from(JSON.stringify({sub:subject})).toString('base64url'), 'fixture'].join('.');
const value = 'base64-'+Buffer.from(JSON.stringify({access_token:token})).toString('base64url');
function at(site: string, cookies: string) {
  vi.stubGlobal('window', {location:{origin:site}});
  vi.stubGlobal('document', {cookie:cookies});
}
afterEach(() => vi.unstubAllGlobals());

describe('exact experiment account identity', () => {
  it('binds the new origin to its own API session fingerprint', async () => {
    at(origin, cookie+'='+value);
    expect(accountIsolationEnabled()).toBe(true);
    const identity = await currentOfflineIdentity();
    expect(identity?.subject).toBe(subject);
    expect(identity?.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  });
  it('does not assign an old deployment cookie to the new account namespace', async () => {
    at(origin, 'sb-fairbanks-compat-perf-89400879355-auth-token='+value);
    expect(await currentOfflineIdentity()).toBeNull();
  });
  it('supports actual split session cookies without guessing another origin', async () => {
    const middle = Math.floor(value.length/2);
    at(origin, cookie+'.0='+value.slice(0,middle)+'; '+cookie+'.1='+value.slice(middle));
    expect((await currentOfflineIdentity())?.subject).toBe(subject);
  });
  it('keeps production and lookalike domains outside experiment isolation', async () => {
    for (const site of ['https://www.fairbankseagle.org', origin+'.invalid']) {
      at(site, cookie+'='+value);
      expect(accountIsolationEnabled()).toBe(false);
      expect(await currentOfflineIdentity()).toBeNull();
    }
  });
});
