import { useQuery } from '@tanstack/react-query';
import { get } from '../api';

export type LibraryScope = 'global' | 'work';
export type SceneFolder = { id: string; name: string; scope: LibraryScope; revision: string; entry_count?: number };
export type LegacySceneComposition = {
  name?: string;
  prompt?: string[];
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
  folder?: string;
  group?: string;
};

export const UNFILED = 'unfiled';

export function createSceneFolderResolver(folders: readonly SceneFolder[]) {
  const known = new Set(folders.map((folder) => folder.id));
  return (item: Pick<SceneItem, 'folder'>) => item.folder && known.has(item.folder) ? item.folder : UNFILED;
}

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

export function legacySceneComposition(item: SceneItem, compositions?: Record<string, LegacySceneComposition>) {
  return item.composition ? compositions?.[item.composition] : undefined;
}

export function scenePrompt(item: SceneItem, legacy?: LegacySceneComposition) {
  return {
    prompt: [...new Set([...(legacy?.prompt ?? []), ...(item.prompt ?? [])])],
    negative: [...new Set([...(item.negative ?? []), ...(legacy?.negative ?? [])])],
  };
}

export function sceneMatches(item: SceneItem, query: string, compositions?: Record<string, LegacySceneComposition>) {
  const prompt = scenePrompt(item, legacySceneComposition(item, compositions));
  const text = [item.name, item.group ?? '', ...prompt.prompt, ...prompt.negative].join(' ').toLocaleLowerCase();
  return text.includes(query.trim().toLocaleLowerCase());
}
