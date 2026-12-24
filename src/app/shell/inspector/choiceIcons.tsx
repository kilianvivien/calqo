import type { ReactNode } from 'react';

/** Small pictures of what a choice does, for the icon rows of the inspector. */
const icon = (children: ReactNode) => (
  <svg
    width={18}
    height={14}
    viewBox="0 0 18 14"
    fill="none"
    stroke="currentColor"
    strokeWidth={1.4}
    aria-hidden="true"
  >
    {children}
  </svg>
);

export const FIT_ICONS = {
  cover: icon(
    <rect
      x={1.5}
      y={1.5}
      width={15}
      height={11}
      rx={1.5}
      fill="currentColor"
    />,
  ),
  contain: icon(
    <>
      <rect x={1.5} y={1.5} width={15} height={11} rx={1.5} />
      <path d="M6 1.5h6v11H6z" fill="currentColor" stroke="none" />
    </>,
  ),
  stretch: icon(
    <>
      <rect x={1.5} y={1.5} width={15} height={11} rx={1.5} />
      <path d="M4 7h10M6 5 4 7l2 2M12 5l2 2-2 2" />
    </>,
  ),
};

export const LINE_ICONS = {
  solid: icon(<path d="M1 7h16" strokeWidth={2} />),
  dashed: icon(<path d="M1 7h16" strokeWidth={2} strokeDasharray="4 2" />),
  dotted: icon(
    <path
      d="M2 7h15"
      strokeWidth={2.4}
      strokeDasharray="0 3.5"
      strokeLinecap="round"
    />,
  ),
};

/** The end of a thick line, against the point where it was drawn to. */
const cap = (strokeLinecap: 'butt' | 'round' | 'square') =>
  icon(
    <>
      <path d="M1 7h10" strokeWidth={6} strokeLinecap={strokeLinecap} />
      <path d="M11 1v12" strokeWidth={1} opacity={0.6} />
    </>,
  );
export const CAP_ICONS = {
  butt: cap('butt'),
  round: cap('round'),
  square: cap('square'),
};

const join = (strokeLinejoin: 'miter' | 'round' | 'bevel') =>
  icon(<path d="M5 14V5h12" strokeWidth={5} strokeLinejoin={strokeLinejoin} />);
export const JOIN_ICONS = {
  miter: join('miter'),
  round: join('round'),
  bevel: join('bevel'),
};
