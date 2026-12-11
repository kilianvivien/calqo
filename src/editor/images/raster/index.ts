import { registerRasterOp } from './rasterPipeline';
import { colorKeyOp } from './ops/colorKey';

/** Entry point for the raster pipeline: importing it registers the built-in
 * op handlers. Later batches register their ops here too. */
registerRasterOp(colorKeyOp);

export * from './rasterPipeline';
export * from './imageEditState';
export {
  COLOR_KEY_OP,
  colorKeyOp,
  colorKeyOpsFromPasses,
  passesFromColorKeyOps,
  type ColorKeyParams,
} from './ops/colorKey';
