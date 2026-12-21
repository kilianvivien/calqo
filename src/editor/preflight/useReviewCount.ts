import { useEffect, useState } from 'react';
import { useActiveProject } from '@/lib/state/selectors';
import { openIssues, runPreflight } from './preflight';

/** Open errors and warnings, rechecked shortly after the document settles. */
export function useReviewCount(): number {
  const project = useActiveProject();
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!project) {
      setCount(0);
      return;
    }
    const timer = window.setTimeout(() => {
      try {
        const issues = openIssues(project, runPreflight(project));
        setCount(issues.filter((issue) => issue.severity !== 'info').length);
      } catch {
        setCount(0);
      }
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [project]);
  return count;
}
