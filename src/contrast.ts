/** How well words can be read on a color (WCAG 2's contrast: 4.5 to 1 for text). No app imports, so tests run it. */
type RGB = [number, number, number];
const rgb = (hex: string): RGB => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as RGB;
const hex = (c: RGB) => `#${c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
const light = (c: RGB) => { const [r, g, b] = c.map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };

/** From 1 (the same) to 21 (black on white). Colors are #RRGGBB. */
export function contrast(a: string, b: string): number {
  const [x, y] = [light(rgb(a)), light(rgb(b))].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** `color` at this strength (0 to 1) over `on`, as one color. */
export const tint = (color: string, strength: number, on = '#FFFFFF') => { const [c, o] = [rgb(color), rgb(on)]; return hex(c.map((v, i) => v * strength + o[i] * (1 - strength)) as RGB); };

/** The color, made only as much darker as it takes to read words in it on `on`. */
export function readable(color: string, on = '#FFFFFF', least = 4.5): string {
  const c = rgb(color);
  for (let k = 1; k > 0; k -= 0.02) { const darker = hex(c.map((v) => v * k) as RGB); if (contrast(darker, on) >= least) return darker; }
  return '#000000';
}
