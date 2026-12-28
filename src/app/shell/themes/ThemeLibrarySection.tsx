import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Clapperboard, Download, Palette, Trash2, Upload } from 'lucide-react';
import { GlassButton, GlassIconButton } from '@/components/glass';
import type { LibraryItemRecord } from '@/lib/adapters';
import {
  exportTheme,
  importTheme,
  motionThemeOfItem,
  themeOfItem,
} from '@/editor/themes/themeLibrary';
import { useUiStore } from '@/lib/state/uiStore';
import { Section } from '../inspector/inspectorFields';
import { RenameButton, RenameField } from '../RenameField';

/** Saved design and animation themes in the Library pane: use, rename, share, delete. */
export function ThemeLibrarySection({
  items,
  onRename,
  onDelete,
  onChanged,
}: {
  items: readonly LibraryItemRecord[];
  onRename: (id: string, name: string) => void;
  onDelete: (item: LibraryItemRecord) => void;
  onChanged: () => void;
}) {
  const { t } = useTranslation('editor');
  const setToolDialog = useUiStore((s) => s.setToolDialog);
  const input = useRef<HTMLInputElement>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const themes = items.flatMap((item) => {
    const look = themeOfItem(item);
    const theme = look ?? motionThemeOfItem(item);
    return theme ? [{ item, theme, look }] : [];
  });
  return (
    <Section title={t('themes.library')}>
      {themes.length === 0 && (
        <p className="px-2 py-1 text-[11.5px] text-[var(--calqo-text-3)]">
          {t('themes.libraryEmpty')}
        </p>
      )}
      {themes.map(({ item, theme, look }) => (
        <div key={item.id} className="flex items-center gap-2 px-2 py-1.5">
          <span
            aria-hidden="true"
            className="grid size-8 shrink-0 place-items-center rounded-[var(--calqo-radius-sm)] text-[13px]"
            style={
              look
                ? {
                    background: look.light.background,
                    color: look.light.accent,
                    fontFamily: `"${look.type.headline.fontFamily}"`,
                  }
                : { background: 'var(--calqo-track)' }
            }
          >
            {look ? 'Aa' : <Clapperboard size={14} />}
          </span>
          {renaming === item.id ? (
            <RenameField
              name={item.name}
              onRename={(name) => onRename(item.id, name)}
              onClose={() => setRenaming(null)}
            />
          ) : (
            <button
              type="button"
              className="min-w-0 flex-1 truncate text-left text-[12px] hover:underline"
              onClick={() =>
                setToolDialog({
                  kind: 'themes',
                  tab: look ? 'design' : 'motion',
                  themeId: item.id,
                })
              }
            >
              {item.name}
            </button>
          )}
          <RenameButton name={item.name} onClick={() => setRenaming(item.id)} />
          <GlassIconButton
            label={t('themes.export', { name: item.name })}
            onClick={() => void exportTheme(theme)}
          >
            <Download size={12} />
          </GlassIconButton>
          <GlassIconButton
            label={t('library.delete')}
            onClick={() => onDelete(item)}
          >
            <Trash2 size={12} />
          </GlassIconButton>
        </div>
      ))}
      {failed && (
        <p role="alert" className="px-2 py-1 text-[11.5px]">
          {t('themes.importFailed')}
        </p>
      )}
      <div className="flex flex-wrap gap-1 px-2 py-1">
        <GlassButton
          onClick={() => setToolDialog({ kind: 'themes', tab: 'design' })}
        >
          <Palette size={12} />
          {t('themes.browse')}
        </GlassButton>
        <GlassButton onClick={() => input.current?.click()}>
          <Upload size={12} />
          {t('themes.import')}
        </GlassButton>
        <input
          ref={input}
          type="file"
          accept=".calqotheme,application/json"
          aria-label={t('themes.import')}
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            setFailed(false);
            void importTheme(file).then(onChanged, () => setFailed(true));
          }}
        />
      </div>
    </Section>
  );
}
