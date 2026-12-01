import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SelectedDetailMediaProvider, useSelectedDetailPhoto } from '../detail-media';
import type { SelectedDetailMedia } from '../detail-loader';
const publicState = vi.hoisted(() => ({ prepared: false, view: null as { photoUrls: Record<string, string> } | null }));
vi.mock('../client', () => ({ usePublicCache: () => publicState }));
function Photo() { const url = useSelectedDetailPhoto('private.png', '/public-fallback.png'); return <img alt="Detail photo" src={url} />; }
afterEach(() => { publicState.prepared = false; publicState.view = null; cleanup(); vi.unstubAllGlobals(); });
describe('account detail local media', () => {
  it('revokes its private blob on context invalidation and renders only the public fallback', async () => {
    const create = vi.fn(() => 'blob:scoped-private-photo'), revoke = vi.fn();
    vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: revoke });
    const media: SelectedDetailMedia = { paths: new Set(['private.png']), readPhoto: vi.fn(async () => new Blob(['image'])) };
    const rendered = render(<SelectedDetailMediaProvider media={media}><Photo /></SelectedDetailMediaProvider>);
    await act(async () => Promise.resolve());
    expect(screen.getByAltText('Detail photo')).toHaveAttribute('src', 'blob:scoped-private-photo');
    rendered.rerender(<SelectedDetailMediaProvider media={null}><Photo /></SelectedDetailMediaProvider>);
    expect(screen.getByAltText('Detail photo')).toHaveAttribute('src', '/public-fallback.png');
    expect(revoke).toHaveBeenCalledWith('blob:scoped-private-photo');
  });
  it('keeps a verified public alias without a private refetch when account history arrives', () => {
    const alias = '/public/ui/media/' + 'a'.repeat(64);
    publicState.prepared = true; publicState.view = { photoUrls: { 'private.png': alias } };
    const media: SelectedDetailMedia = { paths: new Set(['private.png']), readPhoto: vi.fn() };
    render(<SelectedDetailMediaProvider media={media}><Photo /></SelectedDetailMediaProvider>);
    expect(screen.getByAltText('Detail photo')).toHaveAttribute('src', alias);
    expect(media.readPhoto).not.toHaveBeenCalled();
  });
  it('never creates a URL for a delayed response after account media is removed', async () => {
    const create = vi.fn(), revoke = vi.fn(); vi.stubGlobal('URL', { createObjectURL: create, revokeObjectURL: revoke });
    let finish!: (blob: Blob) => void, signal!: AbortSignal;
    const media: SelectedDetailMedia = { paths: new Set(['private.png']), readPhoto: vi.fn((_path: string, nextSignal: AbortSignal) => { signal = nextSignal; return new Promise<Blob>(resolve => { finish = resolve; }); }) };
    const rendered = render(<SelectedDetailMediaProvider media={media}><Photo /></SelectedDetailMediaProvider>);
    expect(screen.getByAltText('Detail photo')).not.toHaveAttribute('src');
    rendered.rerender(<SelectedDetailMediaProvider media={null}><Photo /></SelectedDetailMediaProvider>);
    await act(async () => finish(new Blob(['late private image'])));
    expect(signal.aborted).toBe(true); expect(create).not.toHaveBeenCalled();
    expect(screen.getByAltText('Detail photo')).toHaveAttribute('src', '/public-fallback.png');
  });
});
