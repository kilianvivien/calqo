import { Group, Rect, Text } from 'react-konva';
import { useTranslation } from 'react-i18next';
import type { CalqoArtboard } from '@/lib/schema';
import { useUiStore } from '@/lib/state/uiStore';
import { platformForArtboard, platformGeometry, platformProfile } from '@/editor/preflight/platforms';

/** Platform crop, interface zones and safe area (1.2). Drawn on the editor
 * canvas only; exports render artboards without it. */
export function PlatformOverlay({ artboard, zoom }: { artboard: CalqoArtboard; zoom: number }) {
  const { t } = useTranslation('editor');
  const preview = useUiStore((s) => s.platformPreview);
  if (preview.platform === 'off') return null;
  const profile =
    preview.platform === 'auto' ? platformForArtboard(artboard) : platformProfile(preview.platform);
  if (!profile) return null;
  const geo = platformGeometry(artboard, profile);
  const { width: W, height: H } = artboard;
  const label = 12 / zoom;
  const crop = preview.crop ? geo.crop : undefined;
  return (
    <Group listening={false} name="platform-overlay">
      {crop && (
        <>
          {[
            { x: 0, y: 0, w: W, h: crop.y },
            { x: 0, y: crop.y + crop.h, w: W, h: H - crop.y - crop.h },
            { x: 0, y: crop.y, w: crop.x, h: crop.h },
            { x: crop.x + crop.w, y: crop.y, w: W - crop.x - crop.w, h: crop.h },
          ]
            .filter((r) => r.w > 0 && r.h > 0)
            .map((r, i) => (
              <Rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill="rgba(0,0,0,0.45)" />
            ))}
          <Rect
            x={crop.x}
            y={crop.y}
            width={crop.w}
            height={crop.h}
            stroke="rgba(255,255,255,0.9)"
            strokeWidth={1.5 / zoom}
          />
          {profile.cropKey && (
            <Text
              x={crop.x + 6 / zoom}
              y={crop.y + 6 / zoom}
              text={capitalize(t(`platforms.crops.${profile.cropKey}`))}
              fontSize={label}
              fill="#fff"
            />
          )}
        </>
      )}
      {preview.ui &&
        geo.zones.map((zone) => (
          <Group key={zone.key}>
            <Rect
              x={zone.x}
              y={zone.y}
              width={zone.w}
              height={zone.h}
              fill="rgba(255,149,0,0.22)"
              stroke="rgba(255,149,0,0.8)"
              strokeWidth={1 / zoom}
            />
            <Text
              x={zone.x + 4 / zoom}
              y={zone.y + 4 / zoom}
              width={Math.max(zone.w - 8 / zoom, 1)}
              text={capitalize(t(`platforms.zones.${zone.key}`))}
              fontSize={label}
              fontStyle="bold"
              fill="#8A4B00"
            />
          </Group>
        ))}
      {preview.safe && (
        <Rect
          x={geo.safe.x}
          y={geo.safe.y}
          width={geo.safe.w}
          height={geo.safe.h}
          stroke="rgba(52,199,89,0.85)"
          strokeWidth={1 / zoom}
          dash={[6 / zoom, 4 / zoom]}
        />
      )}
    </Group>
  );
}

const capitalize = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
