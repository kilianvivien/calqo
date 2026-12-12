import { lazy, Suspense, type ReactNode } from 'react';
import type { ImageLayer } from '@/lib/schema';

const CutoutControls = lazy(() => import('./CutoutControls'));

export function CutoutPanel(props: {
  projectId: string;
  layers: ImageLayer[];
  manual?: ReactNode;
  mobile?: boolean;
  startLocal?: boolean;
}) {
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
