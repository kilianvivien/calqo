import type { VersionRecord } from '@/lib/db/dexie';
import type { CalqoProject } from '@/lib/schema';

export type { VersionRecord };

/** Named versions of a project (1.4). They use the project's own assets, which
 * stay stored for as long as the project exists. */
export interface VersionAdapter {
  /** Newest first, without the documents. */
  list(projectId: string): Promise<VersionRecord[]>;
  /** The document of a version, checked as any project read from storage. */
  read(id: string): Promise<CalqoProject | null>;
  save(record: VersionRecord, project: CalqoProject): Promise<void>;
  rename(id: string, name: string): Promise<void>;
  remove(id: string): Promise<void>;
}
