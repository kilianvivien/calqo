import {
  useEffect,
  useId,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
} from 'react';
import {
  POSTER_COPY,
  headlineSize,
  type PosterFormat,
  type PosterLayer,
  type PosterLocale,
  type PosterLooks,
} from './posterCopy';

/** How much of the stage each poster gets beside one or two others. */
const SCALE = [1, 0.6, 0.54];

interface PosterProps {
  locale: PosterLocale;
  looks: PosterLooks;
  /** Layer drawn with the editor's selection box. */
  selected?: PosterLayer;
}

/** The stage the tour plays on. Sizes are in `--u`, one hundredth of the stage,
 * measured here because container units need Safari 16. With several formats it
 * lays them out together, the way Resize produces them. */
export function TourPoster({
  formats,
  scene,
  wipe,
  onWipe,
  wipeLabel,
  scanning,
  description,
  ...poster
}: PosterProps & {
  formats: PosterFormat[];
  /** `layers` pulls the stack apart in 3D, `play` runs the entrance. */
  scene: 'layers' | 'play' | 'still';
  /** Share of the poster showing the untouched photo, 0–100. */
  wipe: number;
  onWipe?: (value: number) => void;
  wipeLabel: string;
  scanning: boolean;
  description: string;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const [unit, setUnit] = useState(0);
  const layers = scene === 'layers';

  useEffect(() => {
    const node = stage.current;
    if (!node) return undefined;
    const measure = () =>
      setUnit(Math.min(node.clientWidth, node.clientHeight) / 100);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, []);

  // The stack leans towards the pointer, so its depth can be explored.
  const tilt = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width - 0.5;
    const y = (event.clientY - box.top) / box.height - 0.5;
    event.currentTarget.style.setProperty('--lean-x', `${y * -16}deg`);
    event.currentTarget.style.setProperty('--lean-y', `${x * 22}deg`);
  };
  const rest = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.style.setProperty('--lean-x', '0deg');
    event.currentTarget.style.setProperty('--lean-y', '0deg');
  };

  return (
    <div
      ref={stage}
      className="tour-stage"
      data-scene={scene}
      data-count={formats.length}
      onPointerMove={layers ? tilt : undefined}
      onPointerLeave={layers ? rest : undefined}
      style={
        {
          '--u': `${unit * SCALE[formats.length - 1]}px`,
          '--wipe': `${wipe}%`,
        } as CSSProperties
      }
    >
      <span className="sr-only">{description}</span>
      {formats.map((format) => (
        <div
          key={format}
          className="tour-frame"
          data-format={format}
          data-scanning={scanning}
        >
          <Poster format={format} {...poster} />
          <div aria-hidden="true" className="tour-plane tour-original">
            <div className="tour-layer tour-subject">
              <Swimmer />
            </div>
          </div>
          {scanning && <span className="tour-scan" />}
          {onWipe && (
            <>
              <input
                type="range"
                min={0}
                max={100}
                value={wipe}
                aria-label={wipeLabel}
                onChange={(event) => onWipe(Number(event.target.value))}
                className="tour-wipe"
              />
              <span className="tour-handle" aria-hidden="true">
                <span />
              </span>
            </>
          )}
        </div>
      ))}
    </div>
  );
}

/** Each layer sits on its own clipped plane, which is what lets the stack come
 * apart without spilling outside the artboard. */
function Poster({
  format,
  locale,
  looks,
  selected,
}: PosterProps & { format: PosterFormat }) {
  const copy = POSTER_COPY[locale];
  const curve = useId();
  return (
    <>
      <div aria-hidden="true" className="tour-plane tour-backdrop" />
      <div aria-hidden="true" className="tour-plane">
        <p
          key={locale}
          lang={locale}
          className="tour-layer tour-headline"
          data-filled={looks.photoText}
          data-selected={selected === 'headline'}
          style={{
            fontSize: `calc(var(--u) * ${headlineSize(locale, format)})`,
          }}
        >
          <span>
            {copy.title[0]}
            <br />
            {copy.title[1]}
          </span>
        </p>
      </div>
      <div aria-hidden="true" className="tour-plane">
        <div
          className="tour-layer tour-subject"
          data-shadow={looks.shadow}
          data-selected={selected === 'subject'}
        >
          <Swimmer />
        </div>
      </div>
      <div aria-hidden="true" className="tour-plane">
        {looks.shape && (
          <div className="tour-layer tour-wave">
            <svg viewBox="0 0 1000 300">
              <path d="M0 90C120 20 220 20 330 80S560 150 680 80S880 20 1000 80V300H0Z" />
              {selected === 'wave' && (
                <g className="tour-nodes">
                  <path
                    pathLength="1"
                    d="M0 90C120 20 220 20 330 80S560 150 680 80S880 20 1000 80"
                  />
                  <path pathLength="1" d="M220 20L440 140M560 150L800 10" />
                  <circle cx="220" cy="20" r="8" />
                  <circle cx="440" cy="140" r="8" />
                  <circle cx="560" cy="150" r="8" />
                  <circle cx="800" cy="10" r="8" />
                  <rect x="321" y="71" width="18" height="18" />
                  <rect x="671" y="71" width="18" height="18" />
                </g>
              )}
            </svg>
          </div>
        )}
        <p
          lang={locale}
          className="tour-layer tour-details"
          data-on-water={looks.shape}
        >
          {copy.when}
          <br />
          {copy.where}
        </p>
      </div>
      <div aria-hidden="true" className="tour-plane">
        <div
          key={String(looks.curved)}
          className="tour-layer tour-seal"
          data-selected={selected === 'seal'}
        >
          <svg viewBox="0 0 200 200">
            <circle cx="100" cy="100" r="98" />
            {looks.curved ? (
              <>
                <path id={curve} fill="none" d="M100 170a70 70 0 1 1 .01 0" />
                <text textLength="424" lengthAdjust="spacing">
                  <textPath href={`#${curve}`}>
                    {`${copy.seal} ✶ ${copy.seal} ✶ `}
                  </textPath>
                </text>
                <path
                  className="tour-moon"
                  d="M118 66a38 38 0 1 0 18 62a32 32 0 1 1-18-62Z"
                />
              </>
            ) : (
              <text x="100" y="110" textAnchor="middle">
                {copy.seal}
              </text>
            )}
          </svg>
        </div>
      </div>
    </>
  );
}

function Swimmer() {
  return (
    <svg viewBox="0 0 400 400">
      <path
        fill="#a85a38"
        d="M0 560L12 400C22 326 96 300 158 286V232H242V286C304 300 378 326 388 400L400 560Z"
      />
      <path
        fill="#8a4529"
        d="M158 258c26 26 58 26 84 0v26c-28 22-56 22-84 0Z"
      />
      <path
        fill="none"
        stroke="#0b1048"
        strokeWidth="20"
        d="M112 298C118 340 134 372 150 404V560M288 298C282 340 266 372 250 404V560"
      />
      <ellipse cx="126" cy="196" rx="13" ry="20" fill="#8a4529" />
      <ellipse cx="274" cy="196" rx="13" ry="20" fill="#8a4529" />
      <path
        fill="#bf6d47"
        d="M128 160C124 250 160 282 200 282S276 250 272 160Z"
      />
      <path
        fill="#a85a38"
        d="M214 160H272C276 250 240 282 200 282C222 262 226 214 214 160Z"
      />
      <path
        fill="#ffd447"
        d="M120 176C106 60 160 34 200 34S294 60 280 176C240 154 160 154 120 176Z"
      />
      <path
        fill="#f2b41f"
        d="M226 38C268 54 290 92 280 176C264 167 246 162 226 160C246 120 246 78 226 38Z"
      />
      <path
        fill="none"
        stroke="#0b1048"
        strokeWidth="11"
        d="M120 180C160 166 240 166 280 180"
      />
      <g stroke="#0b1048" strokeWidth="8" fill="#7ce7e4">
        <rect x="134" y="170" width="58" height="38" rx="19" />
        <rect x="208" y="170" width="58" height="38" rx="19" />
      </g>
      <path
        fill="none"
        stroke="#fff"
        strokeLinecap="round"
        strokeWidth="6"
        d="M150 185q6-6 14-6M224 185q6-6 14-6"
      />
      <path
        fill="none"
        stroke="#7a3a20"
        strokeLinecap="round"
        strokeWidth="6"
        d="M200 208c-3 14-8 18 2 20"
      />
      <path
        fill="#fff"
        d="M174 244C190 250 212 250 228 244C222 266 180 266 174 244Z"
      />
    </svg>
  );
}
