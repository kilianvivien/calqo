import { useEffect, useState } from 'react';
import { useActiveProject } from '@/lib/state/selectors';
import { whenSettled } from '@/lib/utils/interaction';

/** Open errors and warnings, rechecked shortly after the document settles. */
export function useReviewCount(): number {
  const project = useActiveProject();
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!project) {
      setCount(0);
      return;
    }
    let cancelled = false;
    let stopWaiting = () => {};
    const check = async () => {
      try {
        // Loaded on first use to keep the checks out of the launch bundle.
        const { openIssues, runPreflight } = await import('./preflight');
        if (cancelled) return;
        const issues = openIssues(project, runPreflight(project));
        setCount(issues.filter((issue) => issue.severity !== 'info').length);
      } catch {
        if (!cancelled) setCount(0);
      }
    };
    const timer = window.setTimeout(() => {
      stopWaiting = whenSettled(() => void check());
    }, 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      stopWaiting();
    };
  }, [project]);
  return count;
}
