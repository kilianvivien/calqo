import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  CURRENT_SCHEMA_VERSION,
  MissingMigrationError,
  canDowngradeToV1,
  migrateToCurrent,
  migrateV2ToV3,
  safeImportProject,
  toV1CompatibleDocument,
} from '@/lib/schema';
import { COLLECTION_LIMITS, documentBudgetError } from '@/lib/schema/budgets';
import {
  allV2Fixtures,
  v1StaticDocument,
  v2StaticProject,
} from '../fixtures/animation/fixtures';

/** Schema v3 scaffold (roadmap-1.0 §4.6, Batch 0). */
describe('schema migrations', () => {
  it('is at version 4', () => {
    expect(CURRENT_SCHEMA_VERSION).toBe(4);
  });

  it('v2 → v3 only re-stamps the version and never mutates the input', () => {
    const raw = JSON.parse(JSON.stringify(v2StaticProject)) as Record<
      string,
      unknown
    >;
    const migrated = migrateV2ToV3(raw);
    expect(migrated.schemaVersion).toBe(3);
    expect({ ...migrated, schemaVersion: 2 }).toEqual(raw);
    expect(raw.schemaVersion).toBe(2);
  });

  it('round-trips every v2 fixture through v4 unchanged apart from the stamp', () => {
    for (const project of allV2Fixtures) {
      const imported = safeImportProject(JSON.parse(JSON.stringify(project)));
      expect(imported.ok, project.name).toBe(true);
      if (!imported.ok) continue;
      expect(imported.project).toEqual({ ...project, schemaVersion: 4 });
      // A second pass through the importer is a stable no-op.
      const again = safeImportProject(
        JSON.parse(JSON.stringify(imported.project)),
      );
      expect(again.ok && again.project).toEqual(imported.project);
    }
  });

  it('chains v1 → v2 → v3 → v4', () => {
    const migrated = migrateToCurrent(v1StaticDocument) as Record<
      string,
      unknown
    >;
    expect(migrated.schemaVersion).toBe(4);
    expect(safeImportProject(v1StaticDocument).ok).toBe(true);
  });

  it('rejects a v5 document from a newer Calqo with a readable error', () => {
    expect(() => migrateToCurrent({ schemaVersion: 5 })).toThrow(
      MissingMigrationError,
    );
    const result = safeImportProject({ ...v2StaticProject, schemaVersion: 5 });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toMatch(/newer Calqo/i);
  });

  it('still offers the v1 compatibility export for a static project', () => {
    const imported = safeImportProject(
      JSON.parse(JSON.stringify(v2StaticProject)),
    );
    if (!imported.ok) throw new Error('fixture failed to import');
    expect(canDowngradeToV1(imported.project)).toBe(true);
    expect(toV1CompatibleDocument(imported.project)?.schemaVersion).toBe(1);
  });

  it('imports every bundled starter (stored at v2) as a v4 project', () => {
    const dir = join(process.cwd(), 'public', 'starters');
    const files = readdirSync(dir).filter((name) => name.endsWith('.calqo'));
    expect(files.length).toBeGreaterThan(0);
    for (const name of files) {
      const envelope = JSON.parse(readFileSync(join(dir, name), 'utf8')) as {
        project: unknown;
      };
      const result = safeImportProject(envelope.project);
      expect(
        result.ok,
        `${name}: ${result.ok ? '' : result.issues?.join('; ')}`,
      ).toBe(true);
      if (result.ok) expect(result.project.schemaVersion).toBe(4);
    }
  });
});

describe('1.0 collection budgets', () => {
  it('rejects a layer whose collection exceeds its cap', () => {
    for (const [key, limit] of Object.entries(COLLECTION_LIMITS)) {
      const layer = {
        type: 'image',
        w: 10,
        h: 10,
        [key]: new Array(limit + 1).fill(0),
      };
      expect(
        documentBudgetError({ artboards: [{ layers: [layer] }] }),
        key,
      ).toMatch(new RegExp(`too many ${key}`));
      const ok = {
        type: 'image',
        w: 10,
        h: 10,
        [key]: new Array(limit).fill(0),
      };
      expect(
        documentBudgetError({ artboards: [{ layers: [ok] }] }),
        key,
      ).toBeNull();
    }
  });
});
