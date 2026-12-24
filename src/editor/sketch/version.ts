/** Set once files have been exchanged with Sketch itself. Until then only
 * development builds read and write them. */
const SKETCH_CHECKED = false;
export const SKETCH_READY = SKETCH_CHECKED || import.meta.env.DEV;

/** Document versions that Calqo reads. The first is Sketch 44, the oldest that
 * was tried with real files. Up to 146 there is a public schema, and the last
 * is what Sketch's own Figma converter writes. */
export const OLDEST_VERSION = 91;
export const NEWEST_VERSION = 196;
/** The version Calqo writes, the last one that can be checked against the
 * public schema. */
export const WRITTEN_VERSION = 146;
