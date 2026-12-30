import { app, BrowserWindow } from 'electron';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { styleColors } from './core/appearance.js';
import { addRomanizationAsync } from './core/romanization.js';

const verificationPath = path.join(app.isPackaged ? app.getPath('userData') : path.join(app.getAppPath(), '.local'), 'verification');

export async function runSmokeCapture({tray, overlay, settingsWindow, getSettings, smokeErrors,
  syncAvailable, overlayReady, overlayState, sendOverlay, extensionPath}) {
  if (!tray || tray.isDestroyed()) throw new Error('Tray missing');
  await Promise.all([
    waitForPageLoad(overlay),
    waitForPageLoad(settingsWindow)
  ]);
  await overlayReady;
  await overlay.webContents.executeJavaScript(`window.testErrors = [];
    window.addEventListener('error', e => window.testErrors.push(e.message));
    window.addEventListener('unhandledrejection', e => window.testErrors.push(String(e.reason))); true`);

  await mkdir(verificationPath, { recursive: true });
  await new Promise(resolve => setTimeout(resolve, 180));
  const welcome = await settingsWindow.webContents.executeJavaScript(`!!document.querySelector('#welcome')`);
  if (!welcome) smokeErrors.push('First-launch guide not shown');
  if (welcome) {
    const ready = await settingsWindow.webContents.executeJavaScript(`(async () => {
      const notes = document.querySelector('#welcome').shadowRoot.querySelector('header img');
      const skyline = document.querySelector('.panorama');
      await Promise.all([notes.decode(), skyline.decode(), document.fonts.ready]);
      return [notes, skyline].every(img => img.clientWidth > 0 && img.clientHeight > 0);
    })()`);
    if (!ready) smokeErrors.push('Welcome or preview artwork missing');
    await waitForPaint(settingsWindow);
    await writeFile(path.join(verificationPath,'welcome.png'), (await settingsWindow.webContents.capturePage()).toPNG());
    await settingsWindow.webContents.executeJavaScript(`document.querySelector('#welcome').shadowRoot.querySelector('#start').click()`);
    if (process.platform === 'darwin') {
      const validMac = await settingsWindow.webContents.executeJavaScript(`(() => {
        const paired = document.getElementById('pair-details').open;
        document.getElementById('advanced-panel').open = false;
        return paired && document.getElementById('windows-tools').hidden &&
          document.getElementById('clickthrough').textContent.includes('⌘');
      })()`);
      if (!validMac || syncAvailable) smokeErrors.push('Mac pairing or platform controls failed');
      if (app.isPackaged && ['portable-audio','audio_worker.py','scripts/Read-WindowsMedia.ps1']
        .some(name => existsSync(path.join(process.resourcesPath, name)))) smokeErrors.push('Windows runtime in Mac package');
    }
  }
  if (app.isPackaged && process.platform === 'win32') {
    if (!syncAvailable) smokeErrors.push('Bundled audio runtime missing');
    if (!existsSync(path.join(process.resourcesPath, 'scripts', 'Read-WindowsMedia.ps1'))) smokeErrors.push('Media reader missing');
  }
  if (syncAvailable) {
    const check = await settingsWindow.webContents.executeJavaScript(`(async () => {
      const toggle = document.querySelector('#audio-sync');
      if (!toggle || toggle.disabled || toggle.checked) return false;
      const enabled = await window.ktv.updateSettings({ audioSync:true });
      const disabled = await window.ktv.updateSettings({ audioSync:false });
      return enabled.audioSync && !disabled.audioSync;
    })()`);
    if (!check) smokeErrors.push('Audio sync settings did not round trip');
  }
  const introState = structuredClone(overlayState());
  introState.lyrics = { title: 'Test Song', artist: 'Test Artist', source: 'lrc-red', sourceUrl: 'https://lrc.red/s/US8UQ1710001', attribution: 'Timed lyrics provided by lrc.red', lines: [{ start: 8, end: 12, text: 'Intro check', tokens: [{ text: 'Intro', reading: '', start: 8, end: 10 }, { text: 'check', reading: '', start: 10, end: 12 }] }] };
  sendOverlay('state', { state: introState, playback: { title: 'Test Song', artist: 'Test Artist', source: 'spotify', sourceId: 'smoke-intro', duration: 30, position: 0, playing: true, rate: 1, receivedAt: Date.now() }, lookupStatus: { state: 'found' } });
  await new Promise(resolve => setTimeout(resolve, 180));
  const introVisual = await overlay.webContents.executeJavaScript(`(() => {
    const card = document.querySelector('#intro-card');
    const frame = document.querySelector('.intro-card-frame');
    const rows = [...document.querySelectorAll('.lyric-row')];
    return { visible: !card.hidden, title: document.querySelector('#intro-title').textContent, artist: document.querySelector('#intro-artist').textContent, source: document.querySelector('#intro-source').textContent,
      stageVisibility: getComputedStyle(document.querySelector('.lyric-stage')).visibility, frameBackground: getComputedStyle(frame).backgroundColor,
      frameBorder: getComputedStyle(frame).borderTopWidth, sourceCreditVisible: !document.querySelector('#source-credit').hidden,
      sourceCreditText: document.querySelector('#source-credit').textContent, rowRects: rows.map(row => row.getBoundingClientRect().toJSON()) };
  })()`);
  if (!introVisual.visible || introVisual.title !== 'Test Song' || introVisual.artist !== 'Test Artist') smokeErrors.push('intro card did not show the detected title and artist');
  if (introVisual.stageVisibility !== 'hidden') smokeErrors.push('intro card did not hide lyrics until the first cue');
  if (!introVisual.sourceCreditVisible || !/lrc\.red/i.test(introVisual.sourceCreditText)) smokeErrors.push('lrc.red source credit did not appear for lrc.red lyrics');
  if (Number.parseFloat(introVisual.frameBackground.split(',').at(-1)) !== 0 || introVisual.frameBorder !== '0px') smokeErrors.push('intro card has an opaque backing or border');
  if (introVisual.rowRects[0].top >= introVisual.rowRects[1].top) smokeErrors.push('fixed lyric row order changed during the intro');
  const introPng = path.join(verificationPath, 'intro-card.png');
  await mkdir(path.dirname(introPng), { recursive: true });
  await writeFile(introPng, (await overlay.webContents.capturePage()).toPNG());
  sendOverlay('demo', { enabled: true });
  await new Promise(resolve => setTimeout(resolve, 900));
  const readingLayout = await overlay.webContents.executeJavaScript(`(() => {
    const errors = [];
    const readings = [...document.querySelectorAll('.reading')].filter(node => node.textContent.trim());
    const words = [...document.querySelectorAll('.word')];
    if (!readings.length) errors.push('demo rendered no pronunciation readings');
    for (let index = 0; index < readings.length; index++) {
      const reading = readings[index];
      const word = words[index];
      if (reading.dataset.text !== reading.textContent) errors.push('pronunciation reading text data does not match visible text');
      const fillContent = getComputedStyle(reading, '::after').content;
      if (fillContent === 'none' || fillContent === 'normal' || fillContent === '""') errors.push('pronunciation fill layer is missing');
      if (word) {
        const readingProgress = getComputedStyle(reading).getPropertyValue('--progress').trim();
        const wordProgress = getComputedStyle(word).getPropertyValue('--progress').trim();
        if (readingProgress !== wordProgress) errors.push('pronunciation and word progress differ');
        const gap = word.getBoundingClientRect().top - reading.getBoundingClientRect().bottom;
        if (gap < 0 || gap > 8) errors.push('pronunciation and word vertical gap is outside 0–8px');
      }
    }
    return errors;
  })()`);
  smokeErrors.push(...readingLayout.map(error => `overlay layout: ${error}`));
  const firstPair = await overlay.webContents.executeJavaScript(`(() => {
    const rows = [...document.querySelectorAll('.lyric-row')];
    return { indices: rows.map(row => row.dataset.lineIndex ?? null), texts: rows.map(row => row.innerText), rowRects: rows.map(row => row.getBoundingClientRect().toJSON()), row1Rect: rows[1].getBoundingClientRect().toJSON() };
  })()`);
  if (JSON.stringify(firstPair.rowRects) !== JSON.stringify(introVisual.rowRects)) smokeErrors.push('lyric row positions changed after the intro card ended');
  if (JSON.stringify(firstPair.indices) !== JSON.stringify(['0', '1'])) smokeErrors.push(`overlay initial row indices were ${JSON.stringify(firstPair.indices)}`);
  const output = verificationPath;
  await mkdir(output, { recursive: true });
  const overlayPng = path.join(output, 'overlay.png');
  const overlayLongPng = path.join(output, 'overlay-long.png');
  const settingsPng = path.join(output, 'settings.png');
  await writeFile(overlayPng, (await overlay.webContents.capturePage()).toPNG());
  await writeFile(settingsPng, (await settingsWindow.webContents.capturePage()).toPNG());
  await new Promise(resolve => setTimeout(resolve, 3400));
  const middlePair = await overlay.webContents.executeJavaScript(`(() => {
    const rows = [...document.querySelectorAll('.lyric-row')];
    return { indices: rows.map(row => row.dataset.lineIndex ?? null), texts: rows.map(row => row.innerText), row1Rect: rows[1].getBoundingClientRect().toJSON() };
  })()`);
  if (JSON.stringify(middlePair.indices) !== JSON.stringify(['2', '1'])) smokeErrors.push(`overlay indices during line 1 were ${JSON.stringify(middlePair.indices)}`);
  if (middlePair.texts[1] !== firstPair.texts[1]) smokeErrors.push('overlay lower row text changed while line 1 was singing');
  if (JSON.stringify(middlePair.row1Rect) !== JSON.stringify(firstPair.row1Rect)) smokeErrors.push('overlay lower row position changed while line 1 was singing');
  await new Promise(resolve => setTimeout(resolve, 3900));
  const nextPair = await overlay.webContents.executeJavaScript(`(() => {
    const rows = [...document.querySelectorAll('.lyric-row')];
    return { indices: rows.map(row => row.dataset.lineIndex ?? null), texts: rows.map(row => row.innerText), row1Rect: rows[1].getBoundingClientRect().toJSON() };
  })()`);
  if (JSON.stringify(nextPair.indices) !== JSON.stringify(['2', '1'])) smokeErrors.push(`overlay indices after the final cue were ${JSON.stringify(nextPair.indices)}`);
  if (nextPair.texts[1] !== firstPair.texts[1]) smokeErrors.push('overlay lower row text changed when the next pair appeared');
  if (JSON.stringify(nextPair.row1Rect) !== JSON.stringify(firstPair.row1Rect)) smokeErrors.push('overlay lower row position changed when the next pair appeared');
  await writeFile(overlayLongPng, (await overlay.webContents.capturePage()).toPNG());
  sendOverlay('demo', {enabled:false});
  await compareStyles({ overlay, settingsWindow, overlayState, sendOverlay, smokeErrors });
  await settingsWindow.webContents.executeJavaScript(`document.getElementById('setup-open').click()`);
  if (!await settingsWindow.webContents.executeJavaScript(`document.getElementById('pair-details').open && document.getElementById('advanced-panel').open`)) smokeErrors.push('Setup did not open pairing');
  const custom = await settingsWindow.webContents.executeJavaScript(`window.ktv.updateSettings({lineCount:4,rowGap:16,blueColor:'#3479aa',showReadings:false})`);
  await new Promise(resolve => setTimeout(resolve, 250));
  const customRows = await overlay.webContents.executeJavaScript(`[...document.querySelectorAll('.lyric-row')].map(row => row.getBoundingClientRect().toJSON())`);
  if (custom.blueColor !== '#3479aa' || custom.showReadings || customRows.length !== 4 ||
      customRows[3].bottom > overlay.getContentBounds().height || Math.abs(customRows[1].top - customRows[0].bottom - 16) > 1)
    smokeErrors.push('Four-row layout or appearance update failed');
  await settingsWindow.webContents.executeJavaScript(`window.ktv.updateSettings({lineCount:1,showReadings:true})`);
  await new Promise(resolve => setTimeout(resolve, 180));
  if (await overlay.webContents.executeJavaScript(`document.querySelectorAll('.lyric-row').length`) !== 1) smokeErrors.push('Single-row layout failed');
  const ja = await addRomanizationAsync({language:'ja', lines:[{text:'日本語',tokens:[{text:'日本語'}]}]});
  if (!ja.lines[0].tokens[0].reading) smokeErrors.push('Japanese dictionary unavailable');
  if (!existsSync(path.join(extensionPath, 'manifest.json'))) smokeErrors.push('Bridge extension missing');
  smokeErrors.push(...await overlay.webContents.executeJavaScript('window.testErrors'));
  const trayBounds = tray.getBounds();
  const oldSettings = settingsWindow;
  const closed = new Promise(resolve => oldSettings.once('closed', resolve));
  oldSettings.close();
  await closed;
  if (tray.isDestroyed() || overlay.isDestroyed()) smokeErrors.push('Closing Settings stopped the overlay or tray');
  tray.emit('click');
  if (!getSettings() || getSettings() === oldSettings) smokeErrors.push('Tray did not reopen Settings');
  const report = { trayBounds, introPng, overlayPng, overlayLongPng, settingsPng, introVisual, errors: smokeErrors };
  await writeFile(path.join(output, 'smoke-report.json'), JSON.stringify(report, null, 2));
  console.log(`KTV smoke ${smokeErrors.length ? 'FAILED' : 'OK'}: ${overlayPng}; ${overlayLongPng}; ${settingsPng}; errors=${smokeErrors.length}`);
  app.exit(smokeErrors.length ? 1 : 0);
}

async function waitForPaint(window) {
  await window.webContents.executeJavaScript(`new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))`);
}

async function captureLyrics(overlay, errors, name) {
  // A hidden Electron window can still have the preceding transparent frame.
  for (let attempt = 0; attempt < 4; attempt++) {
    await waitForPaint(overlay);
    const frame = await overlay.webContents.capturePage();
    if (!frame.isEmpty() && frame.toBitmap().some((channel, i) => i % 4 === 3 && channel > 0)) return frame;
  }
  errors.push('Empty overlay capture for ' + name);
  return overlay.webContents.capturePage();
}

function waitForPageLoad(window) {
  if (!window || window.isDestroyed() || !window.webContents.isLoadingMainFrame()) return Promise.resolve();
  return new Promise(resolve => window.webContents.once('did-finish-load', resolve));
}

// Exercise the actual settings buttons, then compare the same instant of a
// synthetic duet in each style. The panorama is only a screenshot backdrop.
async function compareStyles({overlay, settingsWindow, overlayState, sendOverlay, smokeErrors}) {
  function line(text, readings, start, singer) {
    return { text, singer, start, end: start + 4, tokens:[...text].map((text,i) => ({
      text, reading:readings.split(' ')[i], readingSource:'generated-pinyin-pro',
      start:start + 4*i/9, end:start + 4*(i+1)/9
    })) };
  }
  const lyrics = { source:'demo', title:'月光', lines:[
    line('月光輕輕落在我窗前','yuè guāng qīng qīng luò zài wǒ chuāng qián',0,'male'),
    line('星光陪我走過這條街','xīng guāng péi wǒ zǒu guò zhè tiáo jiē',4,'female')
  ]};
  const playback = { source:'youtube', sourceId:'preview', duration:12, playing:false,
    position:5.72, rate:1, receivedAt:Date.now() };
  const pause = ms => new Promise(resolve=>setTimeout(resolve, ms));
  const images = [];
  const panorama = await readFile(new URL('./renderer/harbour.svg', import.meta.url), 'base64');
  for (const [style, palette] of Object.entries(styleColors)) {
    const clicked = await settingsWindow.webContents.executeJavaScript(`(() => {
      const buttons = document.querySelectorAll('[data-style="${style}"]');
      if (buttons.length !== 1) return false;
      buttons[0].click(); return true;
    })()`);
    await pause(120);
    const state = overlayState();
    if (!clicked || state.ktvStyle !== style || Object.keys(palette).some(k=>state[k] !== palette[k]))
      smokeErrors.push('Style button failed for ' + style);
    sendOverlay('state', {state:{...state, lyrics},playback});
    await pause(180);
    const valid = await overlay.webContents.executeJavaScript(`(() => {
      const progress = row => [...row.querySelectorAll('.word')].map(w=>parseFloat(w.style.getPropertyValue('--progress')));
      const rows = [...document.querySelectorAll('.lyric-row')];
      return document.documentElement.dataset.ktvStyle === '${style}' && rows.length===2 &&
        progress(rows[0]).length === 9 && progress(rows[0]).every(p=>p===100) &&
        progress(rows[1]).some(p=>p>0 && p<100) && progress(rows[1]).at(-1)===0;
    })()`);
    if (!valid) smokeErrors.push('Duet did not render in ' + style);
    const frame = await captureLyrics(overlay, smokeErrors, style);
    images.push(frame.toDataURL());
  }
  // A heartbeat must advance the loop's clock without redrawing unchanged
  // cue nodes. Pause and seek must still repaint before the next heartbeat.
  await overlay.webContents.executeJavaScript("window.firstWord = document.querySelector('.word'); true");
  const measure = () => overlay.webContents.executeJavaScript(`({
    stable: window.firstWord === document.querySelector('.word'),
    fill: document.querySelectorAll('#row-0 .word')[5]?.style.getPropertyValue('--progress')
  })`);
  sendOverlay('playback', {...playback, playing:true, position:1, receivedAt:Date.now()});
  await pause(120);
  const before = await measure();
  sendOverlay('playback', {...playback, playing:true, position:3, receivedAt:Date.now()});
  await pause(120);
  let advanced = await measure();
  for (let tries=0; advanced.fill !== '100%' && tries<8; tries++) {
    await pause(60);
    advanced = await measure();
  }
  if (!advanced.stable || before.fill !== '0%' || advanced.fill !== '100%')
    smokeErrors.push('Playback updates did not advance the existing row ' + JSON.stringify({ before, advanced }));
  sendOverlay('playback', {...playback, position:0.5});
  await pause(120);
  if (!await overlay.webContents.executeJavaScript(`document.querySelectorAll('#row-0 .word')[5].style.getPropertyValue('--progress') === '0%'`))
    smokeErrors.push('Paused seek left stale highlighting');
  const serif = await settingsWindow.webContents.executeJavaScript(`window.ktv.updateSettings({font:'TV Serif',ktvStyle:'classic',blueColor:'#3530b7',redColor:'#c6283c'})`);
  const english = ['Midnight on the harbour', 'The last ferry glides away'].map((text, i) => {
    const words = text.split(' ');
    const start = i * 4;
    return {text, start, end:start + 4, singer:'male', tokens:words.map((text, j) => ({
      text, start:start + j * 4/words.length, end:start + (j + 1) * 4/words.length
    }))};
  });
  sendOverlay('state', {state:{...overlayState(),lyrics:{source:'demo', title:'Midnight',lines:english}},
    playback:{...playback, sourceId:'serif',position:2.35}});
  const tv = await captureLyrics(overlay, smokeErrors, 'English TV Serif');
  const applied = await overlay.webContents.executeJavaScript(`(() => {
    const words = document.querySelectorAll('.word');
    return words.length === 9 && words[0].textContent === 'Midnight' &&
      getComputedStyle(words[0]).fontFamily.includes('Times New Roman');
  })()`);
  if (serif.font !== 'TV Serif' || !applied) smokeErrors.push('TV Serif did not apply to English lyrics');
  await writeFile(path.join(verificationPath, 'tv-serif.png'), tv.toPNG());
  const sheet = new BrowserWindow({ width: 974, height: 678, useContentSize:true, show:false,
    frame:false, skipTaskbar:true, webPreferences:{sandbox:true, backgroundThrottling:false} });
  const names = ['Classic','Golden','Neon'];
  const tones = ['Indigo / Red','Amber / Bronze','Cyan / Pink'];
  const labels = ['經典', '金曲', '霓虹'];
  const html = `<!doctype html><meta charset="utf-8"><style>
    *{box-sizing:border-box}body{margin:0;background:#0a1742;color:white;font:16px "Segoe UI"}
    section{display:flex;align-items:center;height:226px;border-bottom:1px solid #8094c2}
    section:last-child{border:0}
    aside{padding:50px 0 0 28px;width:214px;height:100%;background:linear-gradient(150deg,#0a1538,#183890 75%,#554ab8)}
    em{font:700 21px "Microsoft JhengHei",sans-serif;color:#c8dcff;letter-spacing:6px}
    h2{font:650 31px "Segoe UI";margin:6px 0}small{color:#dae5ff;font-size:15px}
    img{width:760px;height:100%;object-fit:contain;background:url(data:image/svg+xml;base64,${panorama}) center/cover}
    </style>${images.map((url,i)=>`<section><aside><em lang="zh-Hant">${labels[i]}</em><h2>${names[i]}</h2><small>${tones[i]}</small></aside><img src="${url}"></section>`).join('')}`;
  try {
    await sheet.loadURL('data:text/html;charset=UTF-8,'+encodeURIComponent(html));
    await sheet.webContents.executeJavaScript('Promise.all([...document.images].map(img => img.decode())).then(() => true)');
    await waitForPaint(sheet);
    await writeFile(path.join(verificationPath,'styles.png'), (await sheet.webContents.capturePage()).toPNG());
  } finally { sheet.destroy(); }
}
