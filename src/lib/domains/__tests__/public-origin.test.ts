import {afterEach, describe, expect, it, vi} from 'vitest';
import {callbackDestination, getPublicOrigin} from '../public-origin';

describe('OAuth return origin', () => {
  afterEach(() => vi.unstubAllEnvs());
  it('uses the allowed public host in Cloud Run even when Next constructs an internal URL', () => {
    vi.stubEnv('PUBLIC_HOSTS', 'fairbanks.pages.dev');
    const request = new Request('http://127.0.0.1:3081/api/auth/callback', {headers: {host:'fairbanks.pages.dev'}});
    expect(getPublicOrigin(request)).toBe('https://fairbanks.pages.dev');
    expect(getPublicOrigin(new Request('https://other.example'))).toBeNull();
  });

  it('restricts staging to its single configured public hostname', () => {
    vi.stubEnv('FAIRBANKS_STAGING_HOST', 'staging.pages.dev');
    vi.stubEnv('PUBLIC_HOSTS', 'staging.pages.dev,example.org');
    expect(getPublicOrigin(new Request('https://internal.example', {headers:{host:'example.org'}}))).toBeNull();
    expect(getPublicOrigin(new Request('https://internal.example', {headers:{host:'staging.pages.dev'}}))).toBe('https://staging.pages.dev');
  });

  it('fails closed on Cloud Run without configured hostnames', () => {
    vi.stubEnv('K_SERVICE', 'staging');
    vi.stubEnv('PUBLIC_HOSTS', '');
    expect(getPublicOrigin(new Request('https://example.com'))).toBeNull();
  });

  it('returns users to the same origin after sign-in', () => {
    const origin = 'https://fairbanks.pages.dev';
    expect(callbackDestination('/map?marker=1', origin).href).toBe(origin + '/map?marker=1');
    expect(callbackDestination('//other.example/path', origin).href).toBe(origin + '/manage');
    expect(callbackDestination('https://www.fairbankseagle.org/manage', origin).href).toBe(origin + '/manage');
  });
});
