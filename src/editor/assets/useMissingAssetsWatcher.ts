import { useEffect } from 'react';
import type { CalqoProject } from '@/lib/schema';
import { projectStore } from '@/lib/state/projectStore';
import { useUiStore } from '@/lib/state/uiStore';
import { workspaceStore } from '@/lib/state/workspaceStore';
import { whenSettled } from '@/lib/utils/interaction';
import { collectAssetUsage } from './missingAssets';
import {
  refreshMissingAssets,
  useMissingAssetsStore,
} from './missingAssetsStore';

function signatureOf(project: CalqoProject): string {
  const referenced = [...collectAssetUsage(project).keys()].sort().join('|');
  const manifest = project.assets.map((ref) => ref.id).sort().join('|');
  return `${project.id}#${referenced}#${manifest}`;
}

/**
 * Watch the active project for broken asset references. Detection re-runs only
 * when the set of referenced/manifest asset ids changes (not on every edit),
 * covering the project-open and `.calqo`-import paths. The first time a project
 * shows missing assets, the repair modal opens automatically — dismissable,
 * never blocking. It subscribes outside React so edits don't render the shell.
 */
export function useMissingAssetsWatcher(): void {
  useEffect(() => {
    let disposed = false;
    let timer = 0;
    let stopWaiting = () => {};
    let seen: CalqoProject | undefined;
    let signature = '';

    const active = () => {
      const id = workspaceStore.getState().activeProjectId;
      return id ? projectStore.getState().projects[id] : undefined;
    };
    const check = async () => {
      const project = active();
      if (!project) return;
      const next = signatureOf(project);
      if (next === signature) return;
      signature = next;
      const missing = await refreshMissingAssets(project);
      if (disposed || active()?.id !== project.id) return;
      const store = useMissingAssetsStore.getState();
      if (missing.length > 0 && !store.prompted[project.id]) {
        store.markPrompted(project.id);
        useUiStore.getState().setRepairAssetsOpen(true);
      }
    };
    const schedule = () => {
      const project = active();
      if (project === seen) return;
      seen = project;
      window.clearTimeout(timer);
      stopWaiting();
      timer = window.setTimeout(() => {
        stopWaiting = whenSettled(() => void check());
      }, 350);
    };

    schedule();
    const unsubscribe = [
      projectStore.subscribe(schedule),
      workspaceStore.subscribe(schedule),
    ];
    return () => {
      disposed = true;
      window.clearTimeout(timer);
      stopWaiting();
      unsubscribe.forEach((stop) => stop());
    };
  }, []);
}
