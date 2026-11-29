'use client';

import React, { createContext, useContext, useEffect, useRef, useCallback, useState } from 'react';
import { OfflineDatabase, getOfflineDb, setOfflineActor, getOfflineActor } from './db';
import { useNetworkStatus } from './network';
import { processOutboundQueue, syncPropertyData } from './sync-engine';
import { getPendingCount, getRunnablePendingCount } from './mutations';
import { createClient } from '@/lib/supabase/client';
import { useConfig } from '@/lib/config/client';
import * as store from './store';
import type { InsertItemParams, InsertItemUpdateParams } from './store';
import type { Item, ItemUpdate } from '@/lib/types';
import type { CachedRecord } from './types';
import { accountIsolationEnabled, announceOfflineIdentityChange, currentOfflineIdentity } from './account-identity';
import { accountClient } from './account-client';
import { refreshOfflineCapabilities, forgetOfflineCapabilities, loadOfflineCapability } from './account-capability';
import { usePublicCache } from '@/lib/public-cache/client';
import { publicStore } from '@/lib/public-cache/store';
import type { PublicView } from '@/lib/public-cache/view';

type Cached<T> = T & CachedRecord;

interface OfflineContextValue {
  db: OfflineDatabase;
  isOnline: boolean;
  pendingCount: number;
  isSyncing: boolean;
  getItems: (propertyId: string) => ReturnType<typeof store.getItems>;
  getItem: (id: string) => ReturnType<typeof store.getItem>;
  getItemTypes: (orgId: string) => ReturnType<typeof store.getItemTypes>;
  getCustomFields: (orgId: string) => ReturnType<typeof store.getCustomFields>;
  getItemUpdates: (itemId: string) => ReturnType<typeof store.getItemUpdates>;
  getUpdateTypes: (orgId: string) => ReturnType<typeof store.getUpdateTypes>;
  getUpdateTypeFields: (orgId: string) => ReturnType<typeof store.getUpdateTypeFields>;
  getPhotos: (itemId: string) => ReturnType<typeof store.getPhotos>;
  getEntities: (orgId: string) => ReturnType<typeof store.getEntities>;
  getEntityTypes: (orgId: string) => ReturnType<typeof store.getEntityTypes>;
  insertItem: (params: InsertItemParams) => Promise<{ item: Cached<Item>; mutationId: string }>;
  updateItem: (itemId: string, changes: Record<string, unknown>, orgId: string, propertyId: string) => Promise<{ mutationId: string }>;
  deleteItem: (itemId: string, orgId: string, propertyId: string) => Promise<{ mutationId: string }>;
  insertItemUpdate: (params: InsertItemUpdateParams) => Promise<{ update: Cached<ItemUpdate>; mutationId: string }>;
  syncProperty: (propertyId: string, orgId: string) => Promise<void>;
  triggerSync: () => Promise<void>;
}

const OfflineContext = createContext<OfflineContextValue | null>(null);

export function OfflineProvider({ children, initialUserId=null }: { children: React.ReactNode; initialUserId?:string|null }) {
  const prepared = usePublicCache();
  return prepared.prepared && prepared.view ? <PreparedOfflineProvider view={prepared.view}>{children}</PreparedOfflineProvider> :
    <AccountOfflineProvider initialUserId={initialUserId}>{children}</AccountOfflineProvider>;
}

function PreparedOfflineProvider({ view, children }: { view: PublicView; children: React.ReactNode }) {
  // Compatibility handle only. Public reads below stay in memory; this database
  // never opens a user's account store and never contains an outbound queue.
  const [db] = useState(() => new OfflineDatabase('birdhousemapper-public-' + view.property.id));
  const { isOnline } = useNetworkStatus();
  const denied = async (): Promise<never> => { throw Error('Sign in to save changes'); };
  const value: OfflineContextValue = {
    db, isOnline, pendingCount: 0, isSyncing: false, ...publicStore(view),
    insertItem: denied, updateItem: denied, deleteItem: denied, insertItemUpdate: denied,
    syncProperty: async () => {}, triggerSync: async () => {},
  };
  return <OfflineContext.Provider value={value}>{children}</OfflineContext.Provider>;
}

function AccountOfflineProvider({ children, initialUserId }: { children: React.ReactNode; initialUserId: string | null }) {
  const [actor,setActor]=useState<string|null>(initialUserId);
  const [accountTransition,setAccountTransition]=useState(false);
  const lastPrepared=useRef<string|null>(null);
  if (accountIsolationEnabled()) setOfflineActor(actor);
  const db = getOfflineDb(actor);
  const { isOnline } = useNetworkStatus();
  const config = useConfig();
  const [pendingCount, setPendingCount] = useState(0);
  const [isSyncing, setIsSyncing] = useState(false);
  const syncInProgress = useRef(false);
  const pollIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const refreshPendingCount = useCallback(async () => {
    const count = await getPendingCount(db);
    if (db.accountBound && getOfflineActor()!==db.actorUserId) return;
    setPendingCount(count);
  }, [db]);

  const triggerSync = useCallback(async () => {
    if (syncInProgress.current || !isOnline) return;
    syncInProgress.current = true;
    setIsSyncing(true);

    try {
      // An open, idle browser must not wake the database to drain an empty queue.
      if (await getRunnablePendingCount(db) === 0) {
        await refreshPendingCount();
        return;
      }
      const supabase = await accountClient(db);
      if (!supabase) return;
      if (!db.accountBound) {
        const { data: { user } } = await supabase.auth.getUser();
        if (!user) return;
      }

      await processOutboundQueue(db, supabase);
      await refreshPendingCount();
      if (db.accountBound) await refreshOfflineCapabilities();
    } catch {
      // Sync failed — will retry on next trigger
    } finally {
      syncInProgress.current = false;
      setIsSyncing(false);
    }
  }, [db, isOnline, refreshPendingCount]);

  const syncProperty = useCallback(async (propertyId: string, orgId: string) => {
    if (!isOnline) return;
    try {
      const supabase = await accountClient(db);
      if (!supabase) return;
      await syncPropertyData(db, supabase, propertyId, orgId);
      if (db.accountBound) await refreshOfflineCapabilities();
    } catch {
      // Inbound sync failed — stale data is still usable
    }
  }, [db, isOnline]);

  useEffect(()=>{
    if (!accountIsolationEnabled()) return;
    const client=createClient();
    let disposed=false,checking=false,queued=false;
    async function validateActor(force=false) {
      if (disposed) return;
      if (checking) { queued=true; return; }
      checking=true;
      try {
        const identity=await currentOfflineIdentity();
        if (!identity) {
          if (actor) {
            setAccountTransition(true); setOfflineActor(null);
            await forgetOfflineCapabilities(actor); setActor(null);
            window.location.reload();
          }
          lastPrepared.current=null;
          return;
        }
        if (!force && identity.subject===actor && identity.fingerprint===lastPrepared.current) return;
        const switching=!!actor && identity.subject!==actor;
        if (switching) { setAccountTransition(true); setOfflineActor(null); }
        const verified=navigator.onLine ? await refreshOfflineCapabilities() : (await loadOfflineCapability())?.subject??null;
        if (disposed || verified!==identity.subject) return;
        const again=await currentOfflineIdentity();
        if (!again || again.subject!==identity.subject || again.fingerprint!==identity.fingerprint) return;
        lastPrepared.current=identity.fingerprint;
        if (verified!==actor) {
          setPendingCount(0); setIsSyncing(false); syncInProgress.current=false;
          setActor(verified); announceOfflineIdentityChange();
          if (switching) window.location.reload();
        }
        setAccountTransition(false);
      } catch { /* No new authority on an unavailable or unverified response. */ }
      finally { checking=false; if (queued && !disposed) {queued=false;void validateActor();} }
    }
    const {data:{subscription}}=client.auth.onAuthStateChange((event,session)=>{
      // Do not await Supabase operations from its auth callback lock.
      setTimeout(()=>{
        if (event==='SIGNED_OUT' || session?.user.id!==actor) {
          lastPrepared.current=null;
          if (actor) {setAccountTransition(true);setOfflineActor(null);}
        }
        void validateActor(true);
      },0);
    });
    const check=()=>{if(document.visibilityState==='visible') void validateActor();};
    const foreground=()=>{if(document.visibilityState==='visible') void validateActor(true);};
    window.addEventListener('focus',foreground); window.addEventListener('storage',check);
    document.addEventListener('visibilitychange',foreground);
    const cookieApi='cookieStore' in window ? window.cookieStore as EventTarget : null;
    cookieApi?.addEventListener('change',check);
    const channel=new BroadcastChannel('fairbanks-offline-capability'); channel.addEventListener('message',check);
    void validateActor();
    return()=>{disposed=true;subscription.unsubscribe();window.removeEventListener('focus',foreground);
      window.removeEventListener('storage',check);document.removeEventListener('visibilitychange',foreground);
      cookieApi?.removeEventListener('change',check);channel.close();};
  },[actor]);

  // Sync on connectivity change
  useEffect(() => {
    if (isOnline) { triggerSync(); }
  }, [isOnline, triggerSync]);

  // Sync on visibility change
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && isOnline) { triggerSync(); }
    };
    document.addEventListener('visibilitychange', handleVisibility);
    return () => document.removeEventListener('visibilitychange', handleVisibility);
  }, [isOnline, triggerSync]);

  // Periodic sync every 5 minutes
  useEffect(() => {
    if (isOnline) {
      pollIntervalRef.current = setInterval(triggerSync, 5 * 60 * 1000);
    }
    return () => {
      if (pollIntervalRef.current) { clearInterval(pollIntervalRef.current); pollIntervalRef.current = null; }
    };
  }, [isOnline, triggerSync]);

  // Request persistent storage
  useEffect(() => {
    if (navigator.storage?.persist) { navigator.storage.persist(); }
  }, []);

  // Refresh pending count on mount
  useEffect(() => { refreshPendingCount(); }, [refreshPendingCount]);

  // Auto-sync current property when propertyId or online status changes
  useEffect(() => {
    if (config.propertyId && isOnline) {
      db.properties.get(config.propertyId).then((property) => {
        if (property) syncProperty(property.id, property.org_id);
      });
    }
  }, [config.propertyId, isOnline, syncProperty, db]);

  const value: OfflineContextValue = {
    db, isOnline, pendingCount, isSyncing,
    getItems: (propertyId) => store.getItems(db, propertyId),
    getItem: (id) => store.getItem(db, id),
    getItemTypes: (orgId) => store.getItemTypes(db, orgId),
    getCustomFields: (orgId) => store.getCustomFields(db, orgId),
    getItemUpdates: (itemId) => store.getItemUpdates(db, itemId),
    getUpdateTypes: (orgId) => store.getUpdateTypes(db, orgId),
    getUpdateTypeFields: (orgId) => store.getUpdateTypeFields(db, orgId),
    getPhotos: (itemId) => store.getPhotos(db, itemId),
    getEntities: (orgId) => store.getEntities(db, orgId),
    getEntityTypes: (orgId) => store.getEntityTypes(db, orgId),
    // triggerSync must be scheduled as a macrotask (setTimeout 0), not a
    // microtask. Callers routinely do more awaited work after this mutation
    // resolves — e.g. EditItemForm stores photo blobs keyed by the returned
    // mutationId. If triggerSync ran as a microtask, processOutboundQueue
    // could pick up the mutation and call getPhotoBlobs() BEFORE the blob
    // has been written, silently dropping the photos (the mutation completes
    // without uploading them and removePhotoBlobsByMutation then deletes
    // any blobs that arrived too late). Deferring via setTimeout lets the
    // caller's microtask chain finish first.
    insertItem: (params) => {
      const result = store.insertItem(db, params);
      result.then(() => { refreshPendingCount(); setTimeout(triggerSync, 0); });
      return result;
    },
    updateItem: (itemId, changes, orgId, propertyId) => {
      const result = store.updateItem(db, itemId, changes, orgId, propertyId);
      result.then(() => { refreshPendingCount(); setTimeout(triggerSync, 0); });
      return result;
    },
    deleteItem: (itemId, orgId, propertyId) => {
      const result = store.deleteItem(db, itemId, orgId, propertyId);
      result.then(() => { refreshPendingCount(); setTimeout(triggerSync, 0); });
      return result;
    },
    insertItemUpdate: (params) => {
      const result = store.insertItemUpdate(db, params);
      result.then(() => { refreshPendingCount(); setTimeout(triggerSync, 0); });
      return result;
    },
    syncProperty,
    triggerSync,
  };

  return <OfflineContext.Provider key={db.name} value={value}>{accountTransition ?
    <div className="p-6" role="status">Checking the signed-in account…</div> : children}</OfflineContext.Provider>;
}

export function useOfflineStore(): OfflineContextValue {
  const context = useContext(OfflineContext);
  if (!context) {
    throw new Error('useOfflineStore must be used within an OfflineProvider');
  }
  return context;
}
