/**
 * @fileoverview Curated, static subtitle looks built from renderer-supported style options.
 */

export const SUBTITLE_STYLE_PRESET_CATEGORIES = Object.freeze([
  { id: 'all', label: 'All styles' },
  { id: 'everyday', label: 'Everyday' },
  { id: 'social', label: 'Social' },
  { id: 'placement', label: 'Placement' },
]);

/**
 * Add a preset here to make it available in the burn-in style gallery.
 * Keep `style` limited to the three fields accepted by the subtitle renderer.
 */
export const SUBTITLE_STYLE_PRESETS = Object.freeze([
  {
    id: 'classic-box',
    name: 'Classic box',
    description: 'Clear white text on a dark background.',
    category: 'everyday',
    style: { position: 'bottom', fontScale: 'medium', backgroundStyle: 'box' },
  },
  {
    id: 'clean-caption',
    name: 'Clean caption',
    description: 'A lighter look with a soft shadow.',
    category: 'everyday',
    style: { position: 'bottom', fontScale: 'medium', backgroundStyle: 'clean' },
  },
  {
    id: 'outlined-caption',
    name: 'Outlined caption',
    description: 'An outline for busy backgrounds.',
    category: 'everyday',
    style: { position: 'bottom', fontScale: 'medium', backgroundStyle: 'outline' },
  },
  {
    id: 'compact-caption',
    name: 'Compact',
    description: 'Smaller captions that stay unobtrusive.',
    category: 'everyday',
    style: { position: 'bottom', fontScale: 'small', backgroundStyle: 'clean' },
  },
  {
    id: 'social-bold-box',
    name: 'Bold box',
    description: 'Large, high-contrast captions for short videos.',
    category: 'social',
    style: { position: 'bottom', fontScale: 'large', backgroundStyle: 'box' },
  },
  {
    id: 'social-bold-outline',
    name: 'Bold outline',
    description: 'Large outlined text for colorful footage.',
    category: 'social',
    style: { position: 'bottom', fontScale: 'large', backgroundStyle: 'outline' },
  },
  {
    id: 'social-bold-clean',
    name: 'Bold shadow',
    description: 'Large text with a clean shadow.',
    category: 'social',
    style: { position: 'bottom', fontScale: 'large', backgroundStyle: 'clean' },
  },
  {
    id: 'center-focus',
    name: 'Center focus',
    description: 'Large captions positioned in the center.',
    category: 'social',
    style: { position: 'middle', fontScale: 'large', backgroundStyle: 'outline' },
  },
  {
    id: 'top-box',
    name: 'Top box',
    description: 'Keep captions near the top of the frame.',
    category: 'placement',
    style: { position: 'top', fontScale: 'medium', backgroundStyle: 'box' },
  },
  {
    id: 'top-outline',
    name: 'Top outline',
    description: 'Top-positioned text with an outline.',
    category: 'placement',
    style: { position: 'top', fontScale: 'medium', backgroundStyle: 'outline' },
  },
  {
    id: 'top-clean',
    name: 'Top clean',
    description: 'Top-positioned text with a soft shadow.',
    category: 'placement',
    style: { position: 'top', fontScale: 'medium', backgroundStyle: 'clean' },
  },
  {
    id: 'center-box',
    name: 'Center box',
    description: 'Centered text on a dark background.',
    category: 'placement',
    style: { position: 'middle', fontScale: 'medium', backgroundStyle: 'box' },
  },
]);

/**
 * Finds the exact curated preset matching the supplied renderer style.
 * @param {{ position?: string, fontScale?: string, backgroundStyle?: string } | null} style - Active style values.
 * @returns {string | null} Matching preset ID, or null when the style is custom/unrecognized.
 */
export function resolveSubtitleStylePresetId(style) {
  if (!style || typeof style !== 'object') return null;
  const preset = SUBTITLE_STYLE_PRESETS.find(candidate =>
    candidate.style.position === style.position
    && candidate.style.fontScale === style.fontScale
    && candidate.style.backgroundStyle === style.backgroundStyle);
  return preset?.id || null;
}
