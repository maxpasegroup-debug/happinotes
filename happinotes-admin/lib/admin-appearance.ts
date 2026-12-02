export const fontFamilies = [
  'Quicksand', 'Archivo Narrow', 'Bricolage Grotesque', 'Chivo', 'DM Sans', 'Geist',
  'Instrument Sans', 'Inter', 'Kantumruy Pro', 'Lexend', 'Montagu Slab', 'Mulish',
  'National Park', 'Nunito', 'Overpass', 'Playfair Display', 'Rethink Sans', 'Roboto',
  'Rubik', 'Source Sans 3', 'STIX Two Text', 'Work Sans',
] as const;

export const fontSizes = { original: 'Original', comfortable: 'Comfortable', large: 'Large', largest: 'Extra large' } as const;

const hues: [string, number][] = [
  ['Ruby', 352], ['Rose', 333], ['Berry', 312], ['Orchid', 286], ['Violet', 268],
  ['Indigo', 241], ['Blue', 218], ['Ocean', 198], ['Teal', 175], ['Jade', 152],
  ['Leaf', 126], ['Olive', 83], ['Gold', 46], ['Amber', 32], ['Coral', 14],
];
const tones = [
  { name: 'Muted', saturation: 32, light: 35, dark: 72 },
  { name: 'Soft', saturation: 47, light: 39, dark: 77 },
  { name: 'Classic', saturation: 62, light: 37, dark: 72 },
  { name: 'Vivid', saturation: 79, light: 34, dark: 67 },
];
export const accentPalette = [
  { id: 'original', name: 'Studio lavender', light: '253 53% 49%', dark: '253 84% 78%' },
  ...hues.flatMap(([name, hue]) => tones.map(tone => ({
    id: (name + '-' + tone.name).toLowerCase(), name: tone.name + ' ' + name.toLowerCase(),
    light: `${hue} ${tone.saturation}% ${tone.light}%`,
    dark: `${hue} ${tone.saturation}% ${tone.dark}%`,
  }))),
];
export type AppearancePreferences = { accent: string; font: typeof fontFamilies[number]; size: keyof typeof fontSizes };
export const originalAppearance: AppearancePreferences = { accent: 'original', font: 'Quicksand', size: 'original' };

export function readAppearance(raw: string | null): AppearancePreferences {
  if (!raw) return originalAppearance;
  try {
    const saved = JSON.parse(raw);
    return {
      accent: accentPalette.some(color => color.id === saved?.accent) ? saved.accent : originalAppearance.accent,
      font: fontFamilies.includes(saved?.font) ? saved.font : originalAppearance.font,
      size: Object.hasOwn(fontSizes, saved?.size) ? saved.size : originalAppearance.size,
    };
  } catch { return originalAppearance; }
}
