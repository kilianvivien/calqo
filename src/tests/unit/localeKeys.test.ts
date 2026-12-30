import { describe, expect, it } from 'vitest';
import enCommon from '@/locales/en/common.json';
import enEditor from '@/locales/en/editor.json';
import enErrors from '@/locales/en/errors.json';
import frCommon from '@/locales/fr/common.json';
import frEditor from '@/locales/fr/editor.json';
import frErrors from '@/locales/fr/errors.json';

const LOCALES: Record<string, Record<string, unknown>> = {
  en: { common: enCommon, editor: enEditor, errors: enErrors },
  fr: { common: frCommon, editor: frEditor, errors: frErrors },
};

const sources = import.meta.glob<string>('/src/{app,components,editor}/**/*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
});

function has(bundle: unknown, key: string): boolean {
  const path = key.split('.');
  const last = path.pop()!;
  let node = bundle as Record<string, unknown> | undefined;
  for (const part of path) node = node?.[part] as typeof node;
  return [last, `${last}_one`, `${last}_other`].some(
    (name) => node?.[name] !== undefined,
  );
}

/** Keys written out in `t('…')` that no namespace of the file has. */
function missing(source: string, locale: string): string[] {
  const named = [...source.matchAll(/(?:use|with)Translation\(([^)]*)\)/g)].flatMap(
    // Of several namespaces, a plain key reads the first.
    ([, args]) => args.match(/\w+/)?.[0] ?? [],
  );
  const own = named.length ? named : ['common'];
  return [
    ...source.matchAll(
      /\bt\(\s*'([\w.:-]+)'\s*(?:\)|,(?:\s*\{\s*ns: '(\w+)')?)/g,
    ),
  ]
    .map(([, key, ns]) => (ns ? `${ns}:${key}` : key))
    .filter((key) => {
      const [name, rest] = key.includes(':') ? key.split(':') : [null, key];
      return !(name ? [name] : own).some((ns) => has(LOCALES[locale][ns], rest));
    });
}

describe.each(['en', 'fr'])('interface text in %s', (locale) => {
  it('exists for every key a component names', () => {
    const found = Object.entries(sources).flatMap(([file, source]) =>
      missing(source, locale).map((key) => `${file}: ${key}`),
    );
    expect(Object.keys(sources).length).toBeGreaterThan(50);
    expect(found).toEqual([]);
  });
});
