import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GlassButton } from '@/components/glass';
import { useProjectStore } from '@/lib/state/projectStore';
import type { ImageLayer, LayerSpace } from '@/lib/schema';
import { makeMockup, makePhotoDepth } from '@/editor/commands/depthCommands';
import { subjectSource } from '@/editor/images/photoDepth';
import { supportsSurface } from '@/editor/canvas/planePaint';
import {
  Section,
  SelectField,
  SliderField,
} from '../inspector/inspectorFields';

const hint = 'px-2 text-[12px] leading-snug text-[var(--calqo-text-3)]';

function Insert({ run, label }: { run: () => Promise<void>; label: string }) {
  const { t } = useTranslation('editor');
  const [status, setStatus] = useState<'idle' | 'busy' | 'error'>('idle');
  return (
    <div className="flex flex-col gap-1 px-2 py-1">
      <GlassButton
        disabled={status === 'busy'}
        onClick={async () => {
          setStatus('busy');
          try {
            await run();
            setStatus('idle');
          } catch {
            setStatus('error');
          }
        }}
      >
        {status === 'busy' ? t('space.preparing') : label}
      </GlassButton>
      {status === 'error' && (
        <p role="alert" className="text-[12px]">
          {t('space.failed')}
        </p>
      )}
    </div>
  );
}

export function PhotoDepth({
  projectId,
  layer,
}: {
  projectId: string;
  layer: ImageLayer;
}) {
  const { t } = useTranslation('editor');
  return subjectSource(layer) ? (
    <Insert
      label={t('space.photo')}
      run={() => makePhotoDepth(projectId, layer, t('space.photo'))}
    />
  ) : (
    <p className={hint}>{t('space.cutFirst')}</p>
  );
}

export function SurfaceControls({
  space,
  set,
}: {
  space?: LayerSpace;
  set: (patch: Partial<LayerSpace>) => void;
}) {
  const { t } = useTranslation('editor');
  const supported = supportsSurface();
  return (
    <>
      {(supported || space?.surface) && (
        <SelectField
          label={t('space.surface')}
          value={space?.surface ?? 'none'}
          options={(['none', 'wave', 'curl', 'light', 'focus'] as const)
            .filter(
              (key) => supported || key === 'none' || key === space?.surface,
            )
            .map((value) => ({ value, label: t(`space.${value}`) }))}
          onChange={(value) =>
            set(
              value === 'none'
                ? { surface: undefined, strength: undefined }
                : { surface: value as LayerSpace['surface'] },
            )
          }
        />
      )}
      {!supported ? (
        <p className={hint}>{t('space.noGpu')}</p>
      ) : (
        space?.surface && (
          <>
            <SliderField
              label={t('space.strength')}
              value={Math.round(100 * (space.strength ?? 0.6))}
              min={1}
              max={100}
              onChange={(value) => set({ strength: value / 100 })}
            />
            <p className={hint}>{t('space.surfaceHint')}</p>
          </>
        )
      )}
    </>
  );
}

export function MockupControls({
  projectId,
  boardId,
}: {
  projectId: string;
  boardId: string;
}) {
  const { t } = useTranslation('editor');
  const project = useProjectStore((s) => s.projects[projectId]);
  const [selected, select] = useState('');
  const [frame, choose] = useState('phone');
  const others = project?.artboards.filter((b) => b.id !== boardId);
  if (!others?.length) return null;
  const source = others.find((b) => b.id === selected) ?? others[0];
  return (
    <Section title={t('space.mockup')} defaultOpen={false}>
      <div className="flex flex-col gap-1 py-1">
        <SelectField
          label={t('space.source')}
          value={source.id}
          onChange={select}
          options={others.map((b) => ({ value: b.id, label: b.name }))}
        />
        <SelectField
          label={t('space.frame')}
          value={frame}
          onChange={choose}
          options={['phone', 'poster'].map((value) => ({
            value,
            label: t(`space.${value}`),
          }))}
        />
        <p className={hint}>{t('space.snapshot')}</p>
        <Insert
          label={t('space.insert')}
          run={() => makeMockup(projectId, source.id, frame === 'phone')}
        />
      </div>
    </Section>
  );
}
