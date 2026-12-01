'use client';

import { create } from 'zustand';
import type { ItemUpdate } from '@/lib/types';

export type PendingDelete = {
  updateId: string;
  undoToken: string;
  expiresAtMs: number;
  /**
   * The original row, saved so we can restore it to the offline cache on undo.
   * Null if the caller couldn't locate the row (undo-restore will rely on the
   * next syncPropertyData reconciliation instead).
   */
  update: ItemUpdate | null;
};

type State = {
  pending: PendingDelete | null;
  /**
   * Client-side filter for optimistically-hidden updates. Added on soft-delete,
   * removed on successful undo, retained on toast expiry (row is gone
   * server-side too, so staying hidden is correct).
   */
  hiddenUpdateIds: string[];
  preparedActorKey: string | null;
  preparedPending: PendingDelete | null;
  preparedHiddenUpdateIds: string[];
  setPreparedPending: (actorKey: string, pending: PendingDelete | null) => void;
  markPreparedHidden: (actorKey: string, id: string) => void;
  unmarkPreparedHidden: (actorKey: string, id: string) => void;
  clearPrepared: () => void;
  setPending: (p: PendingDelete) => void;
  clearPending: () => void;
  markHidden: (id: string) => void;
  unmarkHidden: (id: string) => void;
};

export const useDeleteStore = create<State>((set) => ({
  pending: null,
  hiddenUpdateIds: [],
  preparedActorKey: null,
  preparedPending: null,
  preparedHiddenUpdateIds: [],
  setPreparedPending: (actorKey, pending) => set((state) => ({
    preparedActorKey: actorKey, preparedPending: pending,
    preparedHiddenUpdateIds: state.preparedActorKey === actorKey ? state.preparedHiddenUpdateIds : [],
  })),
  markPreparedHidden: (actorKey, id) => set((state) => ({
    preparedActorKey: actorKey,
    preparedPending: state.preparedActorKey === actorKey ? state.preparedPending : null,
    preparedHiddenUpdateIds: state.preparedActorKey === actorKey
      ? Array.from(new Set([...state.preparedHiddenUpdateIds, id])) : [id],
  })),
  unmarkPreparedHidden: (actorKey, id) => set((state) => state.preparedActorKey === actorKey
    ? { preparedHiddenUpdateIds: state.preparedHiddenUpdateIds.filter(value => value !== id) } : {}),
  clearPrepared: () => set({ preparedActorKey: null, preparedPending: null, preparedHiddenUpdateIds: [] }),
  setPending: (p) => set({ pending: p }),
  clearPending: () => set({ pending: null }),
  markHidden: (id) =>
    set((s) => (s.hiddenUpdateIds.includes(id) ? s : { hiddenUpdateIds: [...s.hiddenUpdateIds, id] })),
  unmarkHidden: (id) =>
    set((s) => ({ hiddenUpdateIds: s.hiddenUpdateIds.filter((x) => x !== id) })),
}));
