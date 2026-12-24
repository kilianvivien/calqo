import type { ComponentPropsWithRef, CSSProperties } from 'react';
import { cn } from '@/lib/utils/cn';

/** The one slider of the app. The filled part starts at zero, so a setting that
 * goes both ways shows which way it went. */
export function GlassSlider({
  className,
  style,
  ...props
}: Omit<ComponentPropsWithRef<'input'>, 'type'>) {
  const min = Number(props.min ?? 0);
  const max = Number(props.max ?? 100);
  const at = (value: number) =>
    max > min
      ? Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100))
      : 0;
  const value = at(Number(props.value ?? min));
  const zero = at(0);
  return (
    <input
      {...props}
      type="range"
      className={cn('glass-slider', className)}
      style={
        {
          ...style,
          '--from': `${Math.min(value, zero)}%`,
          '--to': `${Math.max(value, zero)}%`,
        } as CSSProperties
      }
    />
  );
}
