import { lazy } from 'react';
import { loaders } from './dialogLoaders';

/** Parts of the editor most sessions don't open straight away. */
export const ReviewPanel = lazy(() =>
  loaders.review().then((m) => ({ default: m.ReviewPanel })),
);
export const AgentPane = lazy(() =>
  loaders.agent().then((m) => ({ default: m.AgentPane })),
);
export const AnimationInspector = lazy(() =>
  loaders.animationInspector().then((m) => ({ default: m.AnimationInspector })),
);
export const AnimationTransport = lazy(() =>
  loaders.animationTransport().then((m) => ({ default: m.AnimationTransport })),
);
