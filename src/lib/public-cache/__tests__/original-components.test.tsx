import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PublicCacheProvider } from '../client';
import { OfflineProvider, useOfflineStore } from '@/lib/offline/provider';
import { OfflineDatabase, getOfflineActor, setOfflineActor } from '@/lib/offline/db';
import { usePermissions } from '@/lib/permissions/hooks';
import { KnowledgeEmbed } from '@/lib/puck/components/page/KnowledgeEmbed';
import { KnowledgeList } from '@/lib/puck/components/page/KnowledgeList';
import { UpcomingMaintenanceBlock } from '@/components/layout/blocks/UpcomingMaintenanceBlock';
import PublicLink from '../Link';
import { article, item, org, property, view } from './fixture';

const actions = vi.hoisted(() => ({ getKnowledgeItem: vi.fn(), getKnowledgeItems: vi.fn(), getAttachments: vi.fn() }));
vi.mock('@/lib/knowledge/actions', () => actions);
afterEach(() => { cleanup(); vi.restoreAllMocks(); setOfflineActor(null); });

describe('original components supplied by prepared public data', () => {
  it('renders real knowledge and maintenance components without live read actions or API requests', async () => {
    const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(Error('Backend asleep'));
    render(<PublicCacheProvider initial={view()}>
      <KnowledgeEmbed knowledgeItemId={article} showTitle showAttachments textSize="medium" />
      <KnowledgeList tagFilter={['birds']} maxItems={2} layout="list" columns={2} textSize="medium" />
      <UpcomingMaintenanceBlock itemId={item} propertySlug="fixture" />
      <PublicLink href="/map" className="original-link">Explore</PublicLink>
    </PublicCacheProvider>);
    await waitFor(() => expect(screen.getAllByText('Public article')).toHaveLength(2));
    expect(screen.getByText('Published content')).toBeVisible();
    expect(screen.getByText('Public maintenance')).toBeVisible();
    expect(screen.getByRole('link', { name: 'Explore' })).toHaveAttribute('href', '/map');
    expect(network).not.toHaveBeenCalled();
    expect(actions.getKnowledgeItem).not.toHaveBeenCalled();
    expect(actions.getKnowledgeItems).not.toHaveBeenCalled();
    expect(actions.getAttachments).not.toHaveBeenCalled();
  });

  it('cannot inherit cached permissions or read, modify or replay a different account database', async () => {
    const actor = '88888888-8888-4888-8888-888888888888';
    const privateDb = new OfflineDatabase('birdhousemapper-account-public-adapter-fixture', actor);
    await privateDb.items.put({ ...view().rows.items[0], name: 'Private pending edit', _synced_at: '' });
    await privateDb.mutation_queue.put({ id: 'private-pending', table: 'items', operation: 'update', record_id: item,
      payload: { name: 'Private pending edit' }, org_id: org, property_id: property, created_at: 1,
      status: 'pending', retry_count: 0, error: null, actor_user_id: actor });
    setOfflineActor(actor);
    const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(Error('Backend asleep'));
    function Probe() {
      const store = useOfflineStore(); const { permissions } = usePermissions();
      return <button onClick={async () => {
        const row = await store.getItem(item);
        expect(row?.name).toBe('Public marker 42');
        expect(store.db.name).toContain('birdhousemapper-public-');
        expect(permissions.items.edit_any).toBe(false);
        await expect(store.updateItem(item, { name: 'Forbidden' }, org, property)).rejects.toThrow('Sign in');
        await store.triggerSync();
        document.body.dataset.checked = 'yes';
      }}>Check public read</button>;
    }
    try {
      render(<PublicCacheProvider initial={view()}><OfflineProvider initialUserId={actor}><Probe /></OfflineProvider></PublicCacheProvider>);
      fireEvent.click(screen.getByText('Check public read'));
      await waitFor(() => expect(document.body.dataset.checked).toBe('yes'));
      expect(await privateDb.mutation_queue.count()).toBe(1);
      expect((await privateDb.items.get(item))?.name).toBe('Private pending edit');
      expect(getOfflineActor()).toBe(actor);
      expect(network).not.toHaveBeenCalled();
    } finally { delete document.body.dataset.checked; await privateDb.delete(); }
  });
});
