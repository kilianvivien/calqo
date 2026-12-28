import type { ExportBatchRecord, ExportJobRecord } from '@/lib/db/dexie';

export type { ExportBatchRecord, ExportJobRecord };

/** Keeps the export queue and its finished files, so that a restart loses at
 * most the file that was being drawn. */
export interface ExportQueueAdapter {
  /** In the order they were asked for. */
  list(): Promise<ExportJobRecord[]>;
  add(batch: ExportBatchRecord, jobs: ExportJobRecord[]): Promise<void>;
  getBatch(id: string): Promise<ExportBatchRecord | null>;
  /** Update a job, and store its file when it has one. */
  save(job: ExportJobRecord, file?: Blob): Promise<void>;
  getFile(id: string): Promise<Blob | null>;
  /** Remove jobs with their files, and the batches nothing needs any more. */
  remove(ids: string[]): Promise<void>;
}
