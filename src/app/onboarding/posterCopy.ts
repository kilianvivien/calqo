export type PosterLocale = 'en' | 'fr' | 'es' | 'de';
export type PosterFormat = 'square' | 'story' | 'landscape';
export type PosterLook = 'photoText' | 'curved' | 'shape' | 'shadow';
export type PosterLooks = Record<PosterLook, boolean>;
export type PosterLayer = 'headline' | 'subject' | 'wave' | 'seal';

/** The layer each look belongs to, so the tour can show it selected. */
export const LOOK_LAYER: Record<PosterLook, PosterLayer> = {
  photoText: 'headline',
  curved: 'seal',
  shape: 'wave',
  shadow: 'subject',
};

/** Sample copy for the demo poster. This is project content, like a starter,
 * so it follows the poster's language and not the app's. */
export const POSTER_COPY: Record<
  PosterLocale,
  { title: [string, string]; when: string; where: string; seal: string }
> = {
  en: {
    title: ['Night', 'swim'],
    when: 'Friday 18 July, 9 pm',
    where: 'North Lido',
    seal: 'Free entry',
  },
  fr: {
    title: ['Bain', 'de nuit'],
    when: 'Vendredi 18 juillet, 21 h',
    where: 'Piscine du Nord',
    seal: 'Entrée libre',
  },
  es: {
    title: ['Baño', 'nocturno'],
    when: 'Viernes 18 de julio, 21 h',
    where: 'Piscina Norte',
    seal: 'Entrada libre',
  },
  de: {
    title: ['Nacht-', 'schwimmen'],
    when: 'Freitag, 18. Juli, 21 Uhr',
    where: 'Nordbad',
    seal: 'Eintritt frei',
  },
};

/** Width of the longest headline line, in ems. */
const HEADLINE_EMS: Record<PosterLocale, number> = {
  en: 2.5,
  fr: 3.4,
  es: 4.1,
  de: 5.1,
};
/** Width the headline may use, and its largest size, in poster units. */
const HEADLINE: Record<PosterFormat, { width: number; max: number }> = {
  square: { width: 53, max: 16.5 },
  story: { width: 42, max: 13.5 },
  landscape: { width: 46, max: 16 },
};

export function headlineSize(
  locale: PosterLocale,
  format: PosterFormat,
): number {
  const { width, max } = HEADLINE[format];
  return Math.min(max, width / HEADLINE_EMS[locale]);
}
