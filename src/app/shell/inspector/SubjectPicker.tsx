import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { assetStorage, desktop, type PhotoSubjects } from '@/lib/adapters';
import { subjectAt } from '@/editor/images/subjects';

/** When Vision finds several subjects, click the ones to keep. */
export function SubjectPicker({
  assetId,
  value,
  onChange,
}: {
  assetId: string;
  value: number[];
  onChange: (subjects: number[]) => void;
}) {
  const { t } = useTranslation('editor');
  const [map, setMap] = useState<PhotoSubjects | null>(null);
  const [url, setUrl] = useState<string>();
  const overlay = useRef<HTMLCanvasElement>(null);
  const reset = useRef(onChange);
  reset.current = onChange;

  useEffect(() => {
    let disposed = false;
    let objectUrl: string | undefined;
    reset.current([]);
    void assetStorage
      .getAssetBlob(assetId)
      .then(async (blob) => {
        if (!blob || disposed) return;
        const found = await desktop.photoSubjects(blob);
        if (disposed || found.count < 2) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
        setMap(found);
      })
      .catch(() => undefined);
    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [assetId]);

  useEffect(() => {
    const canvas = overlay.current;
    const ctx = canvas?.getContext('2d');
    if (!map || !canvas || !ctx) return;
    canvas.width = map.width;
    canvas.height = map.height;
    const pixels = ctx.createImageData(map.width, map.height);
    // Dim everything that will be removed.
    map.labels.forEach((label, i) => {
      const kept = label > 0 && (!value.length || value.includes(label));
      pixels.data[i * 4 + 3] = kept ? 0 : 150;
    });
    ctx.putImageData(pixels, 0, 0);
  }, [map, value]);

  if (!map || !url) return null;
  const toggle = (subject: number) =>
    onChange(
      value.includes(subject)
        ? value.filter((n) => n !== subject)
        : [...value, subject],
    );
  return (
    <div className="flex flex-col gap-1.5">
      <p>{t('cutout.pickSubject', { count: map.count })}</p>
      <div
        className="relative cursor-pointer overflow-hidden rounded-lg"
        onClick={(event) => {
          const box = event.currentTarget.getBoundingClientRect();
          const subject = subjectAt(
            map,
            (event.clientX - box.left) / box.width,
            (event.clientY - box.top) / box.height,
          );
          if (subject) toggle(subject);
        }}
      >
        <img src={url} alt="" className="block w-full" draggable={false} />
        <canvas ref={overlay} className="absolute inset-0 h-full w-full" />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {Array.from({ length: map.count }, (_, i) => i + 1).map((subject) => (
          <button
            key={subject}
            type="button"
            aria-pressed={value.includes(subject)}
            onClick={() => toggle(subject)}
            className="rounded-md border border-[var(--calqo-divider)] px-2 py-1 aria-pressed:bg-[var(--calqo-accent-soft)] aria-pressed:text-[var(--calqo-accent)]"
          >
            {t('cutout.subject', { number: subject })}
          </button>
        ))}
      </div>
    </div>
  );
}
