import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PublicCacheProvider, usePublicCache } from '../client';
import { view } from './fixture';
import { acceptNativeOfflineView } from '../offline';

class Socket {
  static instances: Socket[] = [];
  readyState = 1;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  onclose: (() => void) | null = null;
  constructor() { Socket.instances.push(this); }
  close() { this.readyState = 3; this.onclose?.(); }
}
const reply = (revision: string, build = 'native-test-build') => Response.json({ ...view(revision), build }, {
  headers: { 'x-public-revision': revision },
});
function Probe() {
  const current = usePublicCache(); const [count, setCount] = useState(0);
  return <section data-testid="original-content"><p>{current.view?.rows.items[0].name}</p>
    <button onClick={() => setCount(count + 1)}>Open state {count}</button></section>;
}
function setup() {
  Socket.instances = [];
  const reload = vi.fn();
  vi.stubGlobal('location', { hostname: 'fairbanks-eagle-update-cache.patjackson52.workers.dev', reload });
  vi.stubGlobal('WebSocket', Socket);
  return { reload, notify: (pending: boolean) => Socket.instances[0].onmessage?.({ data: JSON.stringify({ pending }) }) };
}
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('current public data in the original React tree', () => {
  it('updates an open view without losing state and keeps a pending withdrawal hidden through failures', async () => {
    const { notify } = setup();
    const network = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(reply('42'));
    render(<PublicCacheProvider initial={view()}><Probe /></PublicCacheProvider>);
    await waitFor(() => expect(screen.queryByText('Checking for updates…')).not.toBeInTheDocument());
    expect(network.mock.calls[0][0]).toBe('/public/ui/current.json');
    expect(network.mock.calls[0][1]).toMatchObject({ cache: 'no-store', credentials: 'omit', redirect: 'error' });
    fireEvent.click(screen.getByRole('button', { name: 'Open state 0' }));
    notify(true);
    await waitFor(() => expect(screen.getByTestId('original-content').parentElement).toHaveStyle({ visibility: 'hidden' }));
    network.mockRejectedValueOnce(Error('Temporary transport failure')); notify(false);
    await screen.findByText('Unable to verify this page. Reconnect to check for updates.');
    expect(screen.getByTestId('original-content').parentElement).toHaveStyle({ visibility: 'hidden' });
    network.mockResolvedValueOnce(reply('43')); notify(false);
    await screen.findByText('Public marker 43');
    expect(screen.getByRole('button', { name: 'Open state 1' })).toBeVisible();
    expect(screen.getByTestId('original-content').parentElement).not.toHaveStyle({ visibility: 'hidden' });
    network.mockResolvedValueOnce(reply('41')); notify(false);
    await screen.findByText('Unable to check for updates — showing last-known public data.');
    expect(screen.getByText('Public marker 43')).toBeVisible();
    network.mockResolvedValueOnce(new Response(null, { status: 410 })); notify(false);
    await screen.findByText('This public page is no longer available.');
    expect(screen.queryByText('Public marker 43')).not.toBeInTheDocument();
  });

  it('retains the prepared public tree with account-shaped cookies while freshness runs', async () => {
    const { reload } = setup();
    document.cookie = 'sb-existing-auth-token=synthetic'; document.cookie = 'unrelated=present';
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(reply('43'));
    render(<PublicCacheProvider initial={view()}><Probe /></PublicCacheProvider>);
    await screen.findByText('Public marker 43');
    expect(screen.getByTestId('original-content')).toBeVisible();
    expect(reload).not.toHaveBeenCalled();
    document.cookie = 'sb-existing-auth-token=; Max-Age=0'; document.cookie = 'unrelated=; Max-Age=0';
  });

  it('fails closed on a live RSC mode patch without mounting its account children', async () => {
    setup();
    const href = 'https://fairbanks-eagle-update-cache.patjackson52.workers.dev/map?item=' + view().rows.items[0].id;
    vi.stubGlobal('location', { hostname: new URL(href).hostname, href, reload: vi.fn() });
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(reply('42'));
    const accountMount = vi.fn();
    function IncomingLiveAccount() { accountMount(); return <p>Private live patch</p>; }
    const rendered = render(<PublicCacheProvider initial={view()}><Probe /></PublicCacheProvider>);
    await screen.findByText('Public marker 42');
    rendered.rerender(<PublicCacheProvider initial={null}><IncomingLiveAccount /></PublicCacheProvider>);
    expect(accountMount).not.toHaveBeenCalled();
    expect(screen.queryByText('Private live patch')).not.toBeInTheDocument();
    expect(screen.queryByTestId('original-content')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Reload page' })).toHaveAttribute('href', href);
    // Restoring a prop does not reuse a document whose trust mode crossed.
    rendered.rerender(<PublicCacheProvider initial={view()}><IncomingLiveAccount /></PublicCacheProvider>);
    expect(accountMount).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Reload page' })).toBeVisible();
  });

  it('requires a new document for incoming prepared scope/build changes', async () => {
    setup(); vi.spyOn(globalThis, 'fetch').mockResolvedValue(reply('42'));
    const incomingMount = vi.fn();
    function Incoming() { incomingMount(); return <p>Unrelated incoming children</p>; }
    const rendered = render(<PublicCacheProvider initial={view()}><Probe /></PublicCacheProvider>);
    const changed = { ...view(), build: 'another-build' };
    rendered.rerender(<PublicCacheProvider initial={changed}><Incoming /></PublicCacheProvider>);
    expect(incomingMount).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Reload page' })).toBeVisible();
  });

  it('navigates to a matching new build without granting it account permissions or touching queues', async () => {
    const { reload } = setup();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(reply('43', 'next-native-build'));
    render(<PublicCacheProvider initial={view()}><Probe /></PublicCacheProvider>);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Public marker 43')).not.toBeInTheDocument();
  });
  it('hides the previous property and reloads after a completed binding change even when pending was missed', async () => {
    const { reload } = setup();
    const next = view('43'); const property = '77777777-7777-4777-8777-777777777777';
    next.property.id = property; next.config.propertyId = property;
    next.rows.items = next.rows.items.map(item => ({ ...item, property_id: property }));
    next.rows.photos = next.rows.photos.map(photo => ({ ...photo, property_id: property }));
    vi.spyOn(globalThis,'fetch').mockResolvedValue(Response.json(next,{headers:{'x-public-revision':'43'}}));
    render(<PublicCacheProvider initial={view()}><Probe /></PublicCacheProvider>);
    await waitFor(()=>expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId('original-content').parentElement).toHaveStyle({visibility:'hidden'});
    expect(screen.queryByText('Public marker 43')).not.toBeInTheDocument();
  });

  it('keeps a delayed pre-pending success hidden until a fresh request verifies the same revision',async()=>{
    const {notify}=setup();let release!:(response:Response)=>void;
    const network=vi.spyOn(globalThis,'fetch').mockReturnValueOnce(new Promise(resolve=>{release=resolve;}));
    render(<PublicCacheProvider initial={view()}><Probe /></PublicCacheProvider>);
    await waitFor(()=>expect(network).toHaveBeenCalledTimes(1));
    notify(true);release(reply('42'));
    await waitFor(()=>expect(screen.getByTestId('original-content').parentElement).toHaveStyle({visibility:'hidden'}));
    expect(screen.getByRole('status')).toHaveTextContent('being published');
    network.mockResolvedValueOnce(reply('42'));notify(false);
    await waitFor(()=>expect(screen.getByTestId('original-content').parentElement).not.toHaveStyle({visibility:'hidden'}));
  });

  it.each([false,true])('honors a newer shared-tab floor before applying data or reloading a new build (%s)',async(newBuild)=>{
    const {reload}=setup(),origin='https://fairbanks-eagle-update-cache.patjackson52.workers.dev';
    const buckets=new Map<string,Map<string,Response>>();let tail=Promise.resolve();
    vi.stubGlobal('location',{hostname:new URL(origin).hostname,origin,reload});
    vi.stubGlobal('navigator',{onLine:true,locks:{request:(_name:string,work:()=>Promise<unknown>)=>{
      const result=tail.then(work);tail=result.then(()=>undefined,()=>undefined);return result;
    }}});
    vi.stubGlobal('caches',{open:async(name:string)=>{
      let values=buckets.get(name);if(!values){values=new Map();buckets.set(name,values);}
      const key=(request:Request|string)=>typeof request==='string'?new URL(request,origin).href:request.url;
      return {match:async(request:Request|string)=>values!.get(key(request))?.clone(),
        put:async(request:Request|string,response:Response)=>{values!.set(key(request),response.clone());},
        delete:async(request:Request|string)=>values!.delete(key(request)),keys:async()=>Array.from(values!.keys()).map(url=>new Request(url))};
    },delete:async(name:string)=>buckets.delete(name)});
    let release!:(response:Response)=>void;
    const network=vi.spyOn(globalThis,'fetch').mockReturnValueOnce(new Promise(resolve=>{release=resolve;}));
    render(<PublicCacheProvider initial={view()}><Probe /></PublicCacheProvider>);
    await waitFor(()=>expect(network).toHaveBeenCalledTimes(1));
    // Another tab finishes revision44 while this tab's revision43 HTTP is held.
    expect(await acceptNativeOfflineView(view('44'))).toBe(true);
    release(reply('43',newBuild?'new-build':'native-test-build'));
    await waitFor(()=>expect(screen.getByRole('status')).toHaveTextContent('being published'));
    expect(screen.getByTestId('original-content').parentElement).toHaveStyle({visibility:'hidden'});
    expect(screen.queryByText('Public marker 43')).not.toBeInTheDocument();expect(reload).not.toHaveBeenCalled();
  });
});
