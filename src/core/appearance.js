export const lyricFonts = Object.freeze({
  'Segoe UI': '"Segoe UI"',
  'TV Serif': '"Times New Roman", "PMingLiU", "SimSun", "Yu Mincho", "Batang", serif',
  Arial: 'Arial',
  Georgia: 'Georgia',
  Verdana: 'Verdana'
});

export function isLyricFont(name) {
  return typeof name === 'string' && Object.hasOwn(lyricFonts, name);
}

export function lyricFont(name) {
  return isLyricFont(name) ? lyricFonts[name] : lyricFonts['Segoe UI'];
}

export const styleColors = Object.freeze({
  classic: { blueColor: '#3530b7', redColor: '#c6283c', baseColor: '#ffffff' },
  gold: { blueColor: '#e7b84b', redColor: '#c67834', baseColor: '#fff2cd' },
  neon: { blueColor: '#00c8f0', redColor: '#ff4081', baseColor: '#ffffff' }
});

export const appearanceDefaults = Object.freeze({
  lineCount: 2, rowGap: 8, ktvStyle: 'classic', ...styleColors.classic, showReadings: true
});

export function appearance(input, previous = appearanceDefaults) {
  const ktvStyle = typeof input.ktvStyle === 'string' && Object.hasOwn(styleColors, input.ktvStyle)
    ? input.ktvStyle : previous.ktvStyle;
  const result = { ktvStyle };
  for (const key of ['blueColor', 'redColor', 'baseColor']) {
    result[key] = typeof input[key] === 'string' && /^#[a-f0-9]{6}$/i.test(input[key])
      ? input[key] : previous[key];
  }
  for (const [key, min, max] of [['lineCount', 1, 4], ['rowGap', 0, 40]]) {
    result[key] = Number.isFinite(input[key])
      ? Math.max(min, Math.min(max, Math.round(input[key]))) : previous[key];
  }
  result.showReadings = typeof input.showReadings === 'boolean' ? input.showReadings : previous.showReadings;
  return result;
}

export function fitStage(bounds, { lineCount, rowGap, scale }, area) {
  const width = Math.min(area.width, Math.max(440, bounds.width));
  const height = Math.min(area.height, Math.max(190, Math.ceil(166 * scale) + 34,
    Math.ceil((lineCount * 82 + (lineCount - 1) * rowGap) * scale) + 40));
  const center = (pos, old, size, start, extent) =>
    Math.max(start, Math.min(start + extent - size, Math.round(pos + (old - size) / 2)));
  return {
    x: center(bounds.x, bounds.width, width, area.x, area.width),
    y: center(bounds.y, bounds.height, height, area.y, area.height), width, height
  };
}
