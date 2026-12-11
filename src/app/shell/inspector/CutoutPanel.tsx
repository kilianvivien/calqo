import { lazy, Suspense, type ReactNode } from 'react';
import { useFeatureFlag } from '@/lib/flags';
import type { ImageLayer } from '@/lib/schema';

const CutoutControls = lazy(() => import('./CutoutControls'));

export function CutoutPanel(props: {
  projectId: string;
  layers: ImageLayer[];
  manual?: ReactNode;
  mobile?: boolean;
  startLocal?: boolean;
}) {
  const enabled = useFeatureFlag('smartCutout');
  if (!enabled) return props.manual ?? null;
  if (!props.layers.length || props.layers.some((l) => l.locked)) return null;
  return (
    <Suspense fallback={null}>
      <CutoutControls
        key={props.projectId + ':' + props.layers.map((l) => l.id).join(',')}
        {...props}
      />
    </Suspense>
  );
}
