import { useLayoutEffect, useRef, useState } from 'react';
import type { LayerRendererProps } from './LayerRenderer';

type LayerHandlers = Pick<
  LayerRendererProps,
  | 'onSelect'
  | 'onDragStart'
  | 'onDragMove'
  | 'onDragEnd'
  | 'onTransformStart'
  | 'onTransform'
  | 'onTransformEnd'
  | 'onTextEdit'
  | 'onImageCrop'
>;

/** Handlers that keep their identity and always call the latest version, so a
 * stage can re-render without re-rendering every layer. */
export function useStableLayerHandlers(
  handlers: Required<LayerHandlers>,
): Required<LayerHandlers> {
  const latest = useRef(handlers);
  useLayoutEffect(() => {
    latest.current = handlers;
  });
  const [stable] = useState<Required<LayerHandlers>>(() => ({
    onSelect: (...args) => latest.current.onSelect(...args),
    onDragStart: (...args) => latest.current.onDragStart(...args),
    onDragMove: (...args) => latest.current.onDragMove(...args),
    onDragEnd: (...args) => latest.current.onDragEnd(...args),
    onTransformStart: (...args) => latest.current.onTransformStart(...args),
    onTransform: (...args) => latest.current.onTransform(...args),
    onTransformEnd: (...args) => latest.current.onTransformEnd(...args),
    onTextEdit: (...args) => latest.current.onTextEdit(...args),
    onImageCrop: (...args) => latest.current.onImageCrop(...args),
  }));
  return stable;
}
