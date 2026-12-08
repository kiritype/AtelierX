import { useQuery } from '@tanstack/react-query';
import { get } from '../api';

export type LibraryScope = 'global' | 'work';
export type SceneFolder = { id: string; name: string; scope: LibraryScope; revision: string };
export type SceneFraming = {
  name?: string;
  prompt?: string[];
  background?: string[];
  negative?: string[];
  targets?: string[];
  suggest_slots?: string[];
  hide_outfit?: boolean;
};
export type SceneItem = {
  name: string;
  prompt?: string[];
  negative?: string[];
  composition?: string;
  scene?: SceneFraming;
  folder?: string;
  group?: string;
};

export function useSceneFolders(workId?: string, enabled = true) {
  return useQuery({
    queryKey: ['scene-folders', workId],
    queryFn: async () => {
      const url = workId ? '/api/image/scene-folders?work=' + encodeURIComponent(workId) : '/api/image/scene-folders';
      const folders = await get<SceneFolder[]>(url);
      return Array.isArray(folders) ? folders : [];
    },
    enabled,
  });
}

export function sceneFraming(item: SceneItem, compositions?: Record<string, SceneFraming>) {
  return item.scene ?? (item.composition ? compositions?.[item.composition] : undefined);
}

export function sceneMatches(item: SceneItem, query: string, compositions?: Record<string, SceneFraming>) {
  const framing = sceneFraming(item, compositions);
  const text = [item.name, item.group ?? '', ...(item.prompt ?? []), ...(framing?.prompt ?? []), ...(framing?.background ?? []), ...(item.negative ?? []), ...(framing?.negative ?? [])].join(' ').toLocaleLowerCase();
  return text.includes(query.trim().toLocaleLowerCase());
}
