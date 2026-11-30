const HEX_COLOR = /^#[0-9a-f]{6}$/u;
const DARK_INK = "#111827";
const WHITE_INK = "#ffffff";

export type Rgb = { r: number; g: number; b: number };

export function isHexColor(value: unknown): value is `#${string}` {
  return typeof value === "string" && HEX_COLOR.test(value.toLowerCase());
}

export function rgbOf(color: string): Rgb | null {
  if (!isHexColor(color)) return null;
  const value = Number.parseInt(color.slice(1), 16);
  return { r: (value >> 16) & 0xff, g: (value >> 8) & 0xff, b: value & 0xff };
}

function linearChannel(value: number): number {
  const channel = value / 255;
  return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(color: string): number | null {
  const rgb = rgbOf(color);
  if (!rgb) return null;
  return 0.2126 * linearChannel(rgb.r) + 0.7152 * linearChannel(rgb.g) + 0.0722 * linearChannel(rgb.b);
}

export function contrastRatio(first: string, second: string): number | null {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  if (a === null || b === null) return null;
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

export function readableInk(color: string): "#ffffff" | "#111827" {
  const white = contrastRatio(color, WHITE_INK) ?? 0;
  const dark = contrastRatio(color, DARK_INK) ?? 0;
  return white >= dark ? WHITE_INK : DARK_INK;
}

export function needsContrastRing(color: string): boolean {
  const white = contrastRatio(color, WHITE_INK) ?? 0;
  const dark = contrastRatio(color, DARK_INK) ?? 0;
  return white < 3 && dark < 3;
}
