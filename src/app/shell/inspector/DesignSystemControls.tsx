import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RenameButton, RenameField } from '../RenameField';
import { Component, Plus, Trash2 } from 'lucide-react';
import { GlassButton, GlassIconButton } from '@/components/glass';
import { produce } from 'immer';
import type { CalqoArtboard, CalqoLayer, CalqoProject } from '@/lib/schema';
import type { BrandProfileRecord } from '@/lib/adapters';
import { useUiStore } from '@/lib/state/uiStore';
import { listBrandProfiles, saveBrandProfile } from '@/editor/brand/brandService';
import {
  applyBrandChanges,
  boundLayerIds,
  brandAffectedIds,
  brandChanges,
  brandVariablesOf,
  slotKind,
  slotsFor,
  variableUses,
  withVariableChanges,
  type BrandChange,
  type VariableChange,
  type VariableKind,
  type VariableSlot,
} from '@/editor/brand/variables';
import {
  addVariable,
  applyBrandToProject,
  bindBackgroundVariable,
  bindLayerVariable,
  createComponent,
  deleteComponent,
  renameComponent,
  deleteVariable,
  detachComponentInstance,
  makeMainInstance,
  resetComponentOverrides,
  selectMainInstance,
  setComponentPartFixed,
  updateVariables,
} from '@/editor/commands/componentCommands';
import {
  findComponent,
  instancesOf,
  owningInstance,
  overrideSummary,
  type ComponentInstanceLayer,
} from '@/editor/components/components';
import { ColorSwatchButton } from './ColorSwatchButton';
import { InlineButton, Section, SelectField } from './inspectorFields';

const input =
  'h-8 min-w-0 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-divider)] bg-[var(--calqo-glass)] px-2 text-[12px] outline-none focus:border-[var(--calqo-accent)]';
const note = 'px-2 py-1 text-[11.5px] text-[var(--calqo-text-3)]';

/** Show a proposed project on the canvas while a change is pending. */
function useDocumentPreview(
  project: CalqoProject,
  next: CalqoProject | null,
  layerIds: string[],
) {
  const setPreview = useUiStore((s) => s.setDocumentPreview);
  useEffect(() => {
    if (!next) {
      setPreview(null);
      return;
    }
    setPreview({ projectId: project.id, project: next, layerIds });
    return () => setPreview(null);
    // layerIds is derived from `next`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.id, next, setPreview]);
}

function PendingChange({
  count,
  onApply,
  onCancel,
}: {
  count: number;
  onApply: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation('editor');
  return (
    <div
      role="region"
      aria-label={t('variables.pending')}
      className="mx-2 my-1 rounded-[var(--calqo-radius-sm)] border border-[var(--calqo-accent-ring)] p-2 text-[11.5px]"
    >
      <p className="mb-1 font-medium">{t('variables.affects', { count })}</p>
      <div className="grid grid-cols-2 gap-1">
        <GlassButton variant="ghost" onClick={onCancel}>
          {t('typo.cancel')}
        </GlassButton>
        <GlassButton onClick={onApply}>{t('typo.apply')}</GlassButton>
      </div>
    </div>
  );
}

// --- Project variables -------------------------------------------------------

/** Named colour and spacing variables, with a canvas preview of each change
 * before it applies (Style pane). */
export function VariablesSection({
  project,
  artboard,
}: {
  project: CalqoProject;
  artboard: CalqoArtboard;
}) {
  const { t } = useTranslation('editor');
  const [pending, setPending] = useState<VariableChange | null>(null);
  const [newName, setNewName] = useState('');
  const colors = project.variables?.colors ?? [];
  const spacing = project.variables?.spacing ?? [];
  const next = useMemo(
    () => (pending ? withVariableChanges(project, [pending]) : null),
    [project, pending],
  );
  useDocumentPreview(project, next, pending ? boundLayerIds(artboard.layers, pending.id) : []);
  useEffect(() => setPending(null), [project.id]);

  const uses = (id: string) => variableUses(project, id).length;
  const add = (kind: VariableKind) => {
    const name = newName.trim();
    if (!name) return;
    if (addVariable(project.id, kind, name, kind === 'color' ? '#007AFF' : 16)) setNewName('');
  };
  const row = (kind: VariableKind, id: string, name: string, value: string | number) => {
    const shown = pending?.id === id ? pending.value : value;
    return (
      <div key={id}>
        <div className="flex items-center gap-1.5 px-2 py-1">
          {kind === 'color' ? (
            <ColorSwatchButton
              value={String(shown)}
              size={24}
              label={name}
              onChange={(hex) => setPending({ kind, id, value: hex })}
            />
          ) : (
            <input
              type="number"
              aria-label={name}
              min={0}
              max={10000}
              className={`${input} w-16`}
              value={Number(shown)}
              onChange={(event) =>
                setPending({ kind, id, value: Math.max(0, Number(event.target.value) || 0) })
              }
            />
          )}
          <input
            aria-label={t('variables.name')}
            className={`${input} flex-1`}
            defaultValue={name}
            maxLength={64}
            onBlur={(event) => {
              const next = event.target.value.trim();
              if (next && next !== name) updateVariables(project.id, [{ kind, id, value, name: next }]);
            }}
          />
          <span className="w-6 text-right text-[11px] tabular-nums text-[var(--calqo-text-3)]" title={t('variables.uses')}>
            {uses(id)}
          </span>
          <GlassIconButton label={t('variables.delete')} onClick={() => deleteVariable(project.id, kind, id)}>
            <Trash2 size={12} />
          </GlassIconButton>
        </div>
        {pending?.id === id && (
          <PendingChange
            count={uses(id)}
            onCancel={() => setPending(null)}
            onApply={() => {
              updateVariables(project.id, [pending]);
              setPending(null);
            }}
          />
        )}
      </div>
    );
  };

  return (
    <Section title={t('variables.title')}>
      <p className={note}>{t('variables.hint')}</p>
      {colors.length > 0 && <p className="eyebrow px-2 pt-1">{t('variables.colors')}</p>}
      {colors.map((v) => row('color', v.id, v.name, v.value))}
      {spacing.length > 0 && <p className="eyebrow px-2 pt-1">{t('variables.spacing')}</p>}
      {spacing.map((v) => row('spacing', v.id, v.name, v.value))}
      <div className="flex gap-1 px-2 py-1">
        <input
          className={`${input} flex-1`}
          aria-label={t('variables.newName')}
          placeholder={t('variables.newName')}
          maxLength={64}
          value={newName}
          onChange={(event) => setNewName(event.target.value)}
        />
        <GlassButton disabled={!newName.trim()} onClick={() => add('color')}>
          <Plus size={12} />
          {t('variables.addColor')}
        </GlassButton>
        <GlassButton disabled={!newName.trim()} onClick={() => add('spacing')}>
          <Plus size={12} />
          {t('variables.addSpacing')}
        </GlassButton>
      </div>
      {colors.length > 0 && (
        <SelectField
          label={t('variables.background')}
          value={artboard.backgroundVariable ?? ''}
          options={[
            { value: '', label: t('variables.none') },
            ...colors.map((v) => ({ value: v.id, label: v.name })),
          ]}
          onChange={(id) => bindBackgroundVariable(project.id, artboard.id, id || null)}
        />
      )}
    </Section>
  );
}

// --- Brand -------------------------------------------------------------------

function describe(change: BrandChange): string {
  if (change.kind === 'typography') return change.name;
  return `${change.name}: ${change.from ?? '—'} → ${change.to}`;
}

/** Apply a brand profile's variables to the project, or save the project's
 * variables into a profile (Style pane). */
export function BrandVariablesSection({
  project,
  artboard,
}: {
  project: CalqoProject;
  artboard: CalqoArtboard;
}) {
  const { t } = useTranslation('editor');
  const [profiles, setProfiles] = useState<BrandProfileRecord[]>([]);
  const [profileId, setProfileId] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    void listBrandProfiles().then((list) => {
      setProfiles(list);
      setProfileId((id) => id || list[0]?.id || '');
    });
  }, []);
  const profile = profiles.find((entry) => entry.id === profileId);
  const changes = useMemo(
    () => (profile?.variables ? brandChanges(project, profile.variables) : []),
    [project, profile],
  );
  const next = useMemo(
    () => (previewing && changes.length ? produce(project, (draft) => applyBrandChanges(draft, changes)) : null),
    [project, changes, previewing],
  );
  useDocumentPreview(project, next, previewing ? brandAffectedIds(artboard, changes) : []);
  useEffect(() => {
    setPreviewing(false);
    setSaved(false);
  }, [profileId]);

  if (!profiles.length) return null;
  return (
    <Section title={t('variables.brand')} collapsible defaultOpen={false}>
      <SelectField
        label={t('variables.profile')}
        value={profileId}
        options={profiles.map((entry) => ({ value: entry.id, label: entry.name }))}
        onChange={setProfileId}
      />
      {profile && (
        <>
          <p className={note}>
            {changes.length ? t('variables.brandChanges', { count: changes.length }) : t('variables.brandMatches')}
          </p>
          {changes.length > 0 && !previewing && (
            <InlineButton label={t('variables.previewBrand')} onClick={() => setPreviewing(true)} />
          )}
          {previewing && (
            <>
              <ul className="mx-2 max-h-32 overflow-auto text-[11.5px] text-[var(--calqo-text-3)]">
                {changes.map((change) => (
                  <li key={`${change.kind}-${change.name}`} className="truncate">
                    {change.id ? '' : '+ '}
                    {describe(change)}
                  </li>
                ))}
              </ul>
              <PendingChange
                count={brandAffectedIds(artboard, changes).length}
                onCancel={() => setPreviewing(false)}
                onApply={() => {
                  applyBrandToProject(project.id, changes);
                  setPreviewing(false);
                }}
              />
            </>
          )}
          <InlineButton
            label={saved ? t('variables.savedToBrand') : t('variables.saveToBrand')}
            disabled={saved}
            onClick={() => {
              const variables = brandVariablesOf(project);
              void saveBrandProfile({ ...profile, variables }).then(() => {
                setProfiles((list) =>
                  list.map((entry) => (entry.id === profile.id ? { ...entry, variables } : entry)),
                );
                setSaved(true);
              });
            }}
          />
        </>
      )}
    </Section>
  );
}

// --- Layer bindings ----------------------------------------------------------

/** Link a layer's colours or spacing to project variables. */
export function VariableBindingControls({
  project,
  layer,
}: {
  project: CalqoProject;
  layer: CalqoLayer;
}) {
  const { t } = useTranslation('editor');
  const slots = slotsFor(layer);
  const colors = project.variables?.colors ?? [];
  const spacing = project.variables?.spacing ?? [];
  const usable = slots.filter((slot) => (slotKind(slot) === 'color' ? colors : spacing).length);
  if (!usable.length) return null;
  return (
    <Section title={t('variables.linked')} collapsible defaultOpen={Boolean(layer.variables)}>
      {usable.map((slot: VariableSlot) => {
        const list = slotKind(slot) === 'color' ? colors : spacing;
        return (
          <SelectField
            key={slot}
            label={t(`variables.slots.${slot}`)}
            value={layer.variables?.[slot] ?? ''}
            options={[
              { value: '', label: t('variables.none') },
              ...list.map((v) => ({ value: v.id, label: `${v.name} · ${v.value}` })),
            ]}
            onChange={(id) => bindLayerVariable(project.id, layer.id, slot, id || null)}
          />
        );
      })}
    </Section>
  );
}

// --- Components --------------------------------------------------------------

/** "Create component" for a selection of several layers. */
export function CreateComponentButton({ projectId }: { projectId: string }) {
  const { t } = useTranslation('editor');
  return (
    <InlineButton
      icon={Component}
      label={t('components.create')}
      onClick={() => createComponent(projectId)}
    />
  );
}

function InstanceControls({
  project,
  instance,
}: {
  project: CalqoProject;
  instance: ComponentInstanceLayer;
}) {
  const { t } = useTranslation('editor');
  const [renaming, setRenaming] = useState(false);
  const def = findComponent(project, instance.component.id);
  if (!def) return null;
  const main = Boolean(instance.component.main);
  const count = instancesOf(project, def.id).length;
  const overrides = overrideSummary(def, instance);
  const hasMain = instancesOf(project, def.id).some((ref) => ref.layer.component.main);
  return (
    <Section title={t('components.title')}>
      <div className="flex items-center gap-2 px-2 py-1 text-[12px]">
        <Component size={14} className="text-[var(--calqo-accent)]" />
        {renaming ? (
          <RenameField
            name={def.name}
            onRename={(name) => renameComponent(project.id, def.id, name)}
            onClose={() => setRenaming(false)}
          />
        ) : (
          <>
            <span className="min-w-0 flex-1 truncate font-medium">{def.name}</span>
            <RenameButton name={def.name} onClick={() => setRenaming(true)} />
          </>
        )}
        <span className="text-[11px] text-[var(--calqo-text-3)]">
          {main ? t('components.main') : t('components.instance')}
        </span>
      </div>
      <p className={note}>
        {main ? t('components.mainHint', { count: count - 1 }) : t('components.instanceHint')}
      </p>
      {def.source && (
        <p className={note}>{t('components.fromLibrary', { version: def.source.version })}</p>
      )}
      {!main && overrides.length > 0 && (
        <ul className="mx-2 my-1 text-[11.5px]">
          {overrides.map((entry) => (
            <li key={entry.key} className="flex items-center gap-1">
              <span className="min-w-0 flex-1 truncate">
                {entry.name}: {entry.kinds.map((kind) => t(`components.kinds.${kind}`)).join(', ')}
              </span>
              <button
                type="button"
                className="text-[11px] text-[var(--calqo-accent)] hover:underline"
                onClick={() => resetComponentOverrides(project.id, instance.id, entry.key)}
              >
                {t('components.reset')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="grid grid-cols-2 gap-1 px-2 py-1">
        {!main && (
          <GlassButton
            disabled={!overrides.length}
            onClick={() => resetComponentOverrides(project.id, instance.id)}
          >
            {t('components.resetAll')}
          </GlassButton>
        )}
        {!main && hasMain && (
          <GlassButton variant="ghost" onClick={() => selectMainInstance(project.id, def.id)}>
            {t('components.goToMain')}
          </GlassButton>
        )}
        {!main && (
          <GlassButton variant="ghost" onClick={() => makeMainInstance(project.id, instance.id)}>
            {t('components.makeMain')}
          </GlassButton>
        )}
        <GlassButton variant="ghost" onClick={() => detachComponentInstance(project.id, instance.id)}>
          {t('components.detach')}
        </GlassButton>
        {main && (
          <GlassButton variant="ghost" title={t('components.delete')} aria-label={t('components.delete')} onClick={() => deleteComponent(project.id, def.id)}>
            <Trash2 size={12} />
            {t('components.deleteShort')}
          </GlassButton>
        )}
      </div>
    </Section>
  );
}

function PartControls({
  project,
  instance,
  layer,
}: {
  project: CalqoProject;
  instance: ComponentInstanceLayer;
  layer: CalqoLayer;
}) {
  const { t } = useTranslation('editor');
  const def = findComponent(project, instance.component.id);
  const key = layer.componentKey;
  if (!def || !key) return null;
  const fixed = def.fixed?.includes(key) ?? false;
  const main = Boolean(instance.component.main);
  const overridden = Boolean(instance.component.overrides?.[key]);
  return (
    <Section title={t('components.part', { name: def.name })}>
      <p className={note}>
        {main
          ? t('components.mainPartHint')
          : fixed
            ? t('components.fixedHint')
            : t('components.partHint')}
      </p>
      {main && (
        <label className="flex items-center gap-2 px-2 py-1 text-[12px]">
          <input
            type="checkbox"
            checked={fixed}
            onChange={(event) => setComponentPartFixed(project.id, def.id, key, event.target.checked)}
          />
          {t('components.protect')}
        </label>
      )}
      {!main && overridden && (
        <InlineButton
          label={t('components.resetPart')}
          onClick={() => resetComponentOverrides(project.id, instance.id, key)}
        />
      )}
    </Section>
  );
}

/** Component status and actions for the selected layer. */
export function ComponentControls({
  project,
  artboard,
  layer,
}: {
  project: CalqoProject;
  artboard: CalqoArtboard;
  layer: CalqoLayer;
}) {
  const { t } = useTranslation('editor');
  const instance = owningInstance(artboard.layers, layer.id);
  if (instance && instance.id === layer.id)
    return <InstanceControls project={project} instance={instance} />;
  if (instance) return <PartControls project={project} instance={instance} layer={layer} />;
  if (layer.type !== 'group') return null;
  return (
    <Section title={t('components.title')}>
      <p className={note}>{t('components.createHint')}</p>
      <InlineButton icon={Component} label={t('components.create')} onClick={() => createComponent(project.id)} />
    </Section>
  );
}

