import { createContext, type ReactNode, useContext, useEffect, useMemo, useRef } from 'react';
import { UnsavedRegistry } from '../lib/unsaved';

// The register of unsaved changes (lib/unsaved.ts, #88) and the tab a screen is drawn in.
const Scope = createContext<{ registry: UnsavedRegistry; tab: string } | null>(null);

export type UpdateDraft = { name: string; save?: () => Promise<boolean> };
type ReadUpdateDraft = () => UpdateDraft | null;
const RestartScope = createContext<{
  register: (read: ReadUpdateDraft) => () => void;
  read: () => UpdateDraft[];
} | null>(null);

export function UpdateDraftProvider({ children }: { children: ReactNode }) {
  const readers = useRef(new Set<ReadUpdateDraft>());
  const value = useMemo(() => ({
    register(read: ReadUpdateDraft) {
      readers.current.add(read);
      return () => { readers.current.delete(read); };
    },
    read() {
      return [...readers.current].flatMap((reader) => {
        const draft = reader();
        return draft ? [draft] : [];
      });
    },
  }), []);
  return <RestartScope.Provider value={value}>{children}</RestartScope.Provider>;
}

export function useUpdateDrafts() {
  return useContext(RestartScope)?.read ?? (() => []);
}

export function TabScope({ registry, tab, label, children }: { registry: UnsavedRegistry; tab: string; label?: string; children: ReactNode }) {
  const restart = useContext(RestartScope);
  useEffect(() => restart?.register(() => !registry.dirty(tab) ? null : {
    name: label ?? tab,
    save: registry.canSave(tab) ? () => registry.save(tab) : undefined,
  }), [restart, registry, tab, label]);
  const value = useMemo(() => ({ registry, tab }), [registry, tab]);
  return <Scope.Provider value={value}>{children}</Scope.Provider>;
}

// A screen reports, under its own key, whether it has unsaved changes and how to save them (when it can be saved from
// outside, e.g. "Save all and leave"). Outside a tab (a dialog) it reports nowhere.
export function useUnsaved(key: string, dirty: boolean, save?: () => Promise<boolean>) {
  const scope = useContext(Scope);
  const saveRef = useRef(save);
  saveRef.current = save;
  const hasSave = !!save;
  useEffect(() => {
    scope?.registry.set(scope.tab, key, { dirty, save: hasSave ? () => saveRef.current!() : undefined });
  }, [scope, key, dirty, hasSave]);
  useEffect(() => () => scope?.registry.set(scope.tab, key, null), [scope, key]);
}
