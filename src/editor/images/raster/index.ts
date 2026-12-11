import { registerRasterOp } from './rasterPipeline';
import { cutoutOp } from './ops/cutout';
import { colorKeyOp } from './ops/colorKey';

/** Entry point for the raster pipeline: importing it registers the built-in
 * op handlers. Later batches register their ops here too. */
registerRasterOp(colorKeyOp);
registerRasterOp(cutoutOp);

export * from './rasterPipeline';
export * from './imageEditState';
export {
  COLOR_KEY_OP,
  colorKeyOp,
  colorKeyOpsFromPasses,
  passesFromColorKeyOps,
  type ColorKeyParams,
} from './ops/colorKey';
