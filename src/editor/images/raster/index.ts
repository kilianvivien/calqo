import { replayExpand, replayUpscale } from './ops/wholeImage';
import { applyClone, applyHeal, replayPatch } from './ops/retouch';
import { registerRasterOp } from './rasterPipeline';
import { cutoutOp } from './ops/cutout';
import { colorKeyOp } from './ops/colorKey';

/** Entry point for the raster pipeline: importing it registers the built-in
 * op handlers. Later batches register their ops here too. */
registerRasterOp(colorKeyOp);
registerRasterOp(cutoutOp);
registerRasterOp({ kind: 'heal', apply: applyHeal });
registerRasterOp({ kind: 'clone', apply: applyClone });
registerRasterOp({ kind: 'inpaint', apply: replayPatch });
registerRasterOp({ kind: 'generativeFill', apply: replayPatch });
registerRasterOp({ kind: 'expand', apply: replayExpand });
registerRasterOp({ kind: 'upscale', apply: replayUpscale });

export * from './rasterPipeline';
export * from './imageEditState';
export {
  COLOR_KEY_OP,
  colorKeyOp,
  colorKeyOpsFromPasses,
  passesFromColorKeyOps,
  type ColorKeyParams,
} from './ops/colorKey';
