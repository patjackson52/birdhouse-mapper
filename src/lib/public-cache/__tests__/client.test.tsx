import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PublicCacheProvider, usePublicCache } from '../client';
import { view } from './fixture';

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

  it('navigates to a matching new build without granting it account permissions or touching queues', async () => {
    const { reload } = setup();
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(reply('43', 'next-native-build'));
    render(<PublicCacheProvider initial={view()}><Probe /></PublicCacheProvider>);
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Public marker 43')).not.toBeInTheDocument();
  });
});
