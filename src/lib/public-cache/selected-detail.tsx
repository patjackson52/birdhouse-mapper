'use client';

import { useEffect, useRef, useState } from 'react';
import type { ItemWithDetails } from '@/lib/types';
import { useNetworkStatus } from '@/lib/offline/network';
import { usePublicCache } from './client';
import { usePublicAccount } from './account';
import { loadSelectedAccountDetail, type SelectedAccountDetail } from './detail-loader';

/** Public details remain immediate. Private history is selected-item memory,
 * rendered only under its exact live account/property/item/publication binding. */
export function useSelectedAccountDetail(publicItem: ItemWithDetails | null) {
  const prepared = usePublicCache(), account = usePublicAccount();
  const { isOnline } = useNetworkStatus();
  const actor = account?.actorKey, actorId = account?.user?.id, property = prepared.view?.property;
  const key = prepared.prepared && publicItem && property && isOnline && actor && actorId && !account.loading &&
    account.permissions.items.view && publicItem.property_id === property.id && publicItem.org_id === property.org_id
    ? [actor, property.org_id, property.id, publicItem.id, prepared.view?.revision].join(':') : null;
  const currentKey = useRef(key); currentKey.current = key;
  const accountRef = useRef(account); accountRef.current = account;
  const [state, setState] = useState<{ key: string; detail: SelectedAccountDetail } | null>(null);
  const [failedKey, setFailedKey] = useState<string | null>(null);
  useEffect(() => {
    setState(null); setFailedKey(null);
    if (!key || !publicItem || !property || !actor || !actorId) return;
    let disposed = false, expiryTimer: ReturnType<typeof setTimeout> | undefined;
    const active = async (expected: string) => !disposed && currentKey.current === key &&
      !!await accountRef.current?.isCurrentActor(expected) && !disposed && currentKey.current === key;
    void loadSelectedAccountDetail({ actorId, actorKey: actor, orgId: property.org_id, propertyId: property.id,
      itemId: publicItem.id, publicAuthors: prepared.view?.authorCards ?? [], isCurrentActor: active }).then(async detail => {
      if (!await active(actor) || detail.expiresAt <= Date.now()) return;
      setState({ key, detail });
      expiryTimer = setTimeout(() => { if (!disposed) { setState(null); setFailedKey(key); } }, Math.min(detail.expiresAt - Date.now(), 2_147_483_647));
    }).catch(() => { if (!disposed && currentKey.current === key) setFailedKey(key); });
    return () => { disposed = true; clearTimeout(expiryTimer); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  const detail = key && state?.key === key && state.detail.expiresAt > Date.now() ? state.detail : null;
  return { item: detail?.item ?? publicItem, media: detail?.media ?? null,
    loading: !!key && !detail && failedKey !== key, error: !!key && failedKey === key };
}
