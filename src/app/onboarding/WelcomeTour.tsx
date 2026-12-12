import {
  useEffect,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  Clapperboard,
  Image as ImageIcon,
  Languages,
  LayoutTemplate,
  MapPin,
  Play,
  Plus,
  Proportions,
  Scissors,
  SlidersHorizontal,
  type LucideIcon,
} from 'lucide-react';
import { GlassButton, ModalOverlay } from '@/components/glass';
import { usePhoneLayout } from '@/lib/hooks/useResponsiveMode';
import { TourPoster } from './TourPoster';
import {
  LOOK_LAYER,
  POSTER_COPY,
  type PosterFormat,
  type PosterLocale,
  type PosterLook,
  type PosterLooks,
} from './posterCopy';
import './onboarding.css';

type Step = 'intro' | 'photo' | 'type' | 'languages' | 'sizes' | 'share';
const STEPS: Step[] = ['intro', 'photo', 'type', 'languages', 'sizes', 'share'];
/** Phones render text effects and shapes but do not edit them, so the tour
 * leaves that step out there. */
const PHONE_STEPS = STEPS.filter((step) => step !== 'type');

const LOOKS: PosterLook[] = ['photoText', 'shape', 'curved', 'shadow'];
const ALL_LOOKS: PosterLooks = {
  photoText: true,
  curved: true,
  shape: true,
  shadow: true,
};
const NO_LOOKS: PosterLooks = {
  photoText: false,
  curved: false,
  shape: false,
  shadow: false,
};
const LOCALES: { value: PosterLocale; name: string }[] = [
  { value: 'en', name: 'English' },
  { value: 'fr', name: 'Français' },
  { value: 'es', name: 'Español' },
  { value: 'de', name: 'Deutsch' },
];
const FORMATS: { value: PosterFormat; w: number; h: number }[] = [
  { value: 'square', w: 30, h: 30 },
  { value: 'story', w: 24, h: 42 },
  { value: 'landscape', w: 48, h: 27 },
];
/** Matches the entrance timings in onboarding.css, in percent of the run. */
const TRACKS = [
  { id: 'title', start: 9, length: 37 },
  { id: 'photo', start: 19, length: 45 },
  { id: 'shape', start: 31, length: 41 },
  { id: 'badge', start: 53, length: 42 },
];
const PHONE_FILE_TYPES = ['PNG', 'PDF'];
const FILE_TYPES = ['PNG', 'JPEG', 'WebP', 'SVG', 'PDF', 'HTML', 'GIF', 'MP4'];
const SCAN_MS = 1150;

/** First-run tour: one poster carried from photo to export. Each step is a small
 * exercise on that poster, with a control modelled on the real one and a line
 * saying where to find it. Reopens from Help or Settings. */
export default function WelcomeTour({
  open,
  onClose,
  onStart,
}: {
  open: boolean;
  onClose: () => void;
  onStart: (from: 'starters' | 'blank') => void;
}) {
  const { t, i18n } = useTranslation('common');
  const phone = usePhoneLayout();
  const steps = phone ? PHONE_STEPS : STEPS;
  const firstLocale = i18n.language.startsWith('fr') ? 'fr' : 'en';
  const [step, setStep] = useState<Step>('intro');
  const [locale, setLocale] = useState<PosterLocale>(firstLocale);
  const [translated, setTranslated] = useState(false);
  const [formats, setFormats] = useState<PosterFormat[]>(['square']);
  const [cut, setCut] = useState<'before' | 'scanning' | 'after'>('before');
  const [wipe, setWipe] = useState(100);
  const [looks, setLooks] = useState<PosterLooks>(NO_LOOKS);
  const [look, setLook] = useState<PosterLook | null>(null);
  const [replay, setReplay] = useState(0);

  const index = Math.max(0, steps.indexOf(step));
  const current = steps[index];
  const last = index === steps.length - 1;
  const go = (next: number) =>
    setStep(steps[Math.min(steps.length - 1, Math.max(0, next))]);

  // After the sweep, bring the divider back so both versions can be compared.
  useEffect(() => {
    if (cut !== 'scanning') return undefined;
    const timer = window.setTimeout(() => {
      setCut('after');
      setWipe(66);
    }, SCAN_MS);
    return () => window.clearTimeout(timer);
  }, [cut]);

  // The type step builds the poster up; a step visited before it shows the bare
  // layout, and one visited after it keeps the choices made there.
  const building = current === 'photo' || current === 'type';
  const shownLooks =
    phone || current === 'intro'
      ? ALL_LOOKS
      : building || LOOKS.some((id) => looks[id])
        ? looks
        : ALL_LOOKS;

  const done: Record<Step, boolean> = {
    intro: false,
    photo: cut === 'after',
    type: LOOKS.every((id) => looks[id]),
    languages: translated,
    sizes: formats.length > 1,
    share: false,
  };
  const nextLook = LOOKS.find((id) => !looks[id]);

  const onKeyDown = (event: KeyboardEvent) => {
    // Sliders and radio groups use the arrow keys themselves.
    if (event.target instanceof Element && event.target.closest('input'))
      return;
    if (event.key === 'ArrowRight') go(index + 1);
    if (event.key === 'ArrowLeft') go(index - 1);
  };

  return (
    <ModalOverlay
      open={open}
      onClose={onClose}
      labelledBy="tour-title"
      className="tour glass glass-strong rounded-[28px]"
    >
      <div className="tour-canvas" onKeyDown={onKeyDown}>
        <TourPoster
          key={`${replay}-${current === 'share'}`}
          locale={locale}
          formats={current === 'sizes' ? formats : ['square']}
          looks={shownLooks}
          selected={current === 'type' && look ? LOOK_LAYER[look] : undefined}
          scene={
            current === 'intro'
              ? 'layers'
              : current === 'share' && !phone
                ? 'play'
                : 'still'
          }
          wipe={current === 'photo' ? wipe : 0}
          onWipe={current === 'photo' && cut === 'after' ? setWipe : undefined}
          scanning={current === 'photo' && cut === 'scanning'}
          wipeLabel={t('welcome.photo.compare')}
          description={t('welcome.poster')}
        />
      </div>

      <div className="tour-pane" onKeyDown={onKeyDown}>
        <div className="flex items-center justify-between gap-4">
          <nav aria-label={t('welcome.steps')} className="flex flex-1 gap-1">
            {steps.map((id, position) => (
              <button
                key={id}
                type="button"
                title={t(`welcome.${id}.name`)}
                aria-label={t(`welcome.${id}.name`)}
                aria-current={id === current ? 'step' : undefined}
                onClick={() => setStep(id)}
                className="group flex h-8 max-w-9 flex-1 items-center"
              >
                <span
                  className={[
                    'h-1 w-full rounded-full transition-colors',
                    position <= index
                      ? 'bg-[var(--calqo-accent)]'
                      : 'bg-[var(--calqo-text-3)] opacity-35 group-hover:opacity-70',
                  ].join(' ')}
                />
              </button>
            ))}
          </nav>
          <GlassButton variant="ghost" onClick={onClose}>
            {t(last ? 'actions.close' : 'welcome.skip')}
          </GlassButton>
        </div>

        <div className="calqo-scroll flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div key={current} className="tour-copy my-auto space-y-4 py-4">
            <div aria-live="polite" className="space-y-2.5">
              <h2 id="tour-title" className="tour-title">
                {t(
                  last && phone
                    ? 'welcome.share.phoneTitle'
                    : `welcome.${current}.title`,
                )}
              </h2>
              <p className="max-w-[46ch] text-[14px] leading-relaxed text-[var(--calqo-text-2)]">
                {t(
                  phone && (last || current === 'intro')
                    ? `welcome.${current}.phone`
                    : `welcome.${current}.body`,
                )}
              </p>
            </div>

            {current === 'photo' && (
              <Task
                icon={ImageIcon}
                title={t('welcome.photo.task')}
                done={done.photo}
                doneLabel={t('welcome.done')}
              >
                <div className={cut === 'before' ? 'tour-coach' : undefined}>
                  <button
                    type="button"
                    className="tour-row w-full text-left"
                    disabled={cut === 'scanning'}
                    onClick={() => {
                      if (cut === 'after') {
                        setCut('before');
                        setWipe(100);
                      } else {
                        setCut('scanning');
                        setWipe(0);
                      }
                    }}
                  >
                    <Scissors size={16} aria-hidden="true" />
                    {t(
                      cut === 'after'
                        ? 'welcome.photo.undo'
                        : 'welcome.photo.cut',
                    )}
                  </button>
                </div>
              </Task>
            )}

            {current === 'type' && (
              <Task
                icon={SlidersHorizontal}
                title={t('welcome.type.task')}
                done={done.type}
                doneLabel={t('welcome.done')}
              >
                {LOOKS.map((id) => (
                  <label
                    key={id}
                    className={`tour-row justify-between ${id === nextLook ? 'tour-coach' : ''}`}
                  >
                    {t(`welcome.type.${id}`)}
                    <span className="tool-controls flex">
                      <input
                        type="checkbox"
                        role="switch"
                        className="tool-switch"
                        checked={looks[id]}
                        onChange={(event) => {
                          setLooks({ ...looks, [id]: event.target.checked });
                          setLook(id);
                        }}
                      />
                    </span>
                  </label>
                ))}
              </Task>
            )}

            {current === 'languages' && (
              <Task
                icon={Languages}
                title={t('welcome.languages.task')}
                done={done.languages}
                doneLabel={t('welcome.done')}
              >
                {LOCALES.map(({ value, name }, position) => (
                  <label
                    key={value}
                    className={`tour-row ${
                      !translated &&
                      position ===
                        LOCALES.findIndex((item) => item.value !== firstLocale)
                        ? 'tour-coach'
                        : ''
                    }`}
                  >
                    <input
                      type="radio"
                      name="tour-language"
                      checked={locale === value}
                      onChange={() => {
                        setLocale(value);
                        setTranslated(true);
                      }}
                    />
                    <span className="w-[72px] text-[var(--calqo-text-2)]">
                      {name}
                    </span>
                    <span lang={value} className="font-semibold">
                      {POSTER_COPY[value].title.join(' ').replace('- ', '')}
                    </span>
                  </label>
                ))}
              </Task>
            )}

            {current === 'sizes' && (
              <Task
                icon={Proportions}
                title={t('welcome.sizes.task')}
                done={done.sizes}
                doneLabel={t('welcome.done')}
              >
                <div className="flex">
                  {FORMATS.map(({ value, w, h }) => (
                    <label
                      key={value}
                      className={`tour-size ${
                        value ===
                        FORMATS.find((item) => !formats.includes(item.value))
                          ?.value
                          ? 'tour-coach'
                          : ''
                      }`}
                      style={
                        {
                          '--sheet-w': `${w}px`,
                          '--sheet-h': `${h}px`,
                        } as CSSProperties
                      }
                    >
                      <input
                        type="checkbox"
                        checked={formats.includes(value)}
                        // The square is the original and always stays.
                        disabled={value === 'square'}
                        onChange={(event) =>
                          setFormats(
                            FORMATS.map((item) => item.value).filter((id) =>
                              id === value
                                ? event.target.checked
                                : formats.includes(id),
                            ),
                          )
                        }
                      />
                      <i aria-hidden="true" />
                      {t(`welcome.sizes.${value}`)}
                    </label>
                  ))}
                </div>
              </Task>
            )}

            {current === 'share' && (
              <>
                {!phone && (
                  <Task
                    icon={Clapperboard}
                    title={t('welcome.share.task')}
                    action={
                      <button
                        type="button"
                        aria-label={t('welcome.share.replay')}
                        title={t('welcome.share.replay')}
                        onClick={() => setReplay(replay + 1)}
                        className="-my-1 grid h-8 w-8 place-items-center rounded-full bg-[var(--calqo-accent)] text-[var(--calqo-text-on-accent)] active:scale-95"
                      >
                        <Play
                          size={14}
                          fill="currentColor"
                          aria-hidden="true"
                        />
                      </button>
                    }
                  >
                    <div
                      key={replay}
                      className="tour-tracks"
                      aria-hidden="true"
                    >
                      {TRACKS.map(({ id, start, length }) => (
                        <span
                          key={id}
                          style={{
                            marginLeft: `${start}%`,
                            width: `${length}%`,
                          }}
                        >
                          {t(`welcome.share.track.${id}`)}
                        </span>
                      ))}
                    </div>
                  </Task>
                )}
                <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[13.5px] font-semibold">
                  {(phone ? PHONE_FILE_TYPES : FILE_TYPES).map((type) => (
                    <li key={type}>{type}</li>
                  ))}
                </ul>
              </>
            )}

            {current !== 'intro' && (
              <p className="flex max-w-[46ch] gap-2 text-[12.5px] leading-relaxed text-[var(--calqo-text-2)]">
                <MapPin
                  size={14}
                  aria-hidden="true"
                  className="mt-[3px] shrink-0 text-[var(--calqo-accent)]"
                />
                {t(`welcome.${current}.${phone ? 'wherePhone' : 'where'}`)}
              </p>
            )}
          </div>
        </div>

        {last ? (
          <div className="flex gap-2">
            {/* Shares its key with Next, so keyboard focus stays on the main action. */}
            <GlassButton
              key="main"
              variant="primary"
              className="h-11 flex-1"
              onClick={() => onStart('starters')}
            >
              <LayoutTemplate size={15} aria-hidden="true" />
              {t('welcome.share.starters')}
            </GlassButton>
            <GlassButton
              className="h-11 flex-1"
              onClick={() => onStart('blank')}
            >
              <Plus size={15} aria-hidden="true" />
              {t('welcome.share.blank')}
            </GlassButton>
          </div>
        ) : (
          <div className="flex gap-2">
            {index > 0 && (
              <GlassButton className="h-11 px-5" onClick={() => go(index - 1)}>
                {t('welcome.back')}
              </GlassButton>
            )}
            <GlassButton
              key="main"
              variant="primary"
              data-autofocus
              className="h-11 flex-1"
              onClick={() => go(index + 1)}
            >
              {t(index === 0 ? 'welcome.begin' : 'welcome.next')}
            </GlassButton>
          </div>
        )}
      </div>
    </ModalOverlay>
  );
}

/** One exercise, framed like an inspector section. */
function Task({
  icon: Icon,
  title,
  done = false,
  doneLabel,
  action,
  children,
}: {
  icon: LucideIcon;
  title: string;
  done?: boolean;
  doneLabel?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="tour-task">
      <div className="tour-task-head">
        <Icon
          size={15}
          aria-hidden="true"
          className="shrink-0 text-[var(--calqo-accent)]"
        />
        <h3 className="flex-1">{title}</h3>
        {action}
        <span role="status">
          {done && (
            <span className="tour-done flex items-center gap-1 text-[var(--calqo-accent)]">
              <Check size={14} strokeWidth={3} aria-hidden="true" />
              {doneLabel}
            </span>
          )}
        </span>
      </div>
      {children}
    </section>
  );
}
