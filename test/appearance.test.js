import test from 'node:test';
import assert from 'node:assert/strict';
import { appearance, appearanceDefaults, fitStage, lyricFont, lyricFonts } from '../src/core/appearance.js';

test('appearance settings survive serialization and reject invalid patch fields', () => {
  const saved = appearance({ lineCount: 8, rowGap: -1, blueColor: '#fFA012', showReadings: false });
  assert.deepEqual(saved, { ...appearanceDefaults, lineCount: 4, rowGap: 0, blueColor: '#fFA012', showReadings: false });
  assert.deepEqual(appearance(JSON.parse(JSON.stringify(saved))), saved);
  assert.deepEqual(appearance({ lineCount: NaN, blueColor: 'url(x)', showReadings: 'yes', pairingToken: 'secret' }, saved), saved);
});

test('row growth keeps the center where possible and stays on the active display', () => {
  const area = { x: -1280, y: 0, width: 1280, height: 720 };
  const bounds = { x: -1000, y: 230, width: 760, height: 260 };
  const style = { lineCount: 4, rowGap: 40, scale: 1 };
  const next = fitStage(bounds, style, area);
  assert.equal(next.y + next.height / 2, 360);
  assert.deepEqual(fitStage({...bounds, y: 500}, {...style, scale: 2}, area), {...bounds, y: 0, height: 720});
});

test('style choices survive reload and preserve custom colors separately', () => {
  const saved = appearance({ktvStyle:'neon', blueColor:'#123abc'});
  assert.equal(saved.ktvStyle, 'neon');
  assert.deepEqual(appearance(JSON.parse(JSON.stringify(saved))), saved);
  for (const invalid of ['__proto__', ['classic'], 'gilt', undefined]) {
    assert.deepEqual(appearance({ktvStyle:invalid}, saved), saved);
  }
  assert.equal(appearance({blueColor:'#123abc'}).ktvStyle, 'classic');
});

test('TV Serif supports Latin and CJK fonts and only accepts preset names', () => {
  assert.match(lyricFont('TV Serif'), /Times New Roman.*SimSun.*serif/);
  for (const name of Object.keys(lyricFonts)) assert.equal(lyricFont(name), lyricFonts[name]);
  for (const value of ['__proto__', 'constructor', ['Arial'], null, 'url(https://example.com)']) {
    assert.equal(lyricFont(value), lyricFont('Segoe UI'));
  }
});
