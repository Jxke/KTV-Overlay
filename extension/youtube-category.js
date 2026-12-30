(() => {
  function readCategory(doc = document) {
    const meta = doc.querySelector('meta[itemprop="genre"]');
    return String(meta?.getAttribute('content') || '').trim();
  }
  function readVideoTitle(doc = document, visibleTitle = '', videoId = '') {
    const current = String(visibleTitle || '').trim();
    const meta = doc.querySelector('meta[itemprop="name"]') || doc.querySelector('meta[property="og:title"]');
    const canonical = String(meta?.getAttribute('content') || '').trim();
    const metaId = String(doc.querySelector('meta[itemprop="videoId"]')?.getAttribute('content') || '').trim();
    // Only trust a differing canonical title when it is explicitly bound to this video.
    if (canonical && videoId && metaId === videoId) return canonical;
    return current || canonical;
  }
  function isMusicCategory(category) {
    return String(category || '').trim().toLocaleLowerCase() === 'music';
  }
  // Read only timestamped credits. Never forward the full video description.
  function songChapters(description) {
    const entries = [];
    for (const line of String(description || '').slice(0, 12000).split(/\r?\n/u)) {
      const match = line.trim().match(/^(?:\d{1,3}[.)]\s*)?[\[(【]?(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)[\])】]?\s*(?:[-–—|:：]\s*)?(.{1,320})$/u);
      if (!match || (match[1] && Number(match[2]) >= 60)) continue;
      const start = Number(match[1] || 0) * 3600 + Number(match[2]) * 60 + Number(match[3]);
      if (start <= (entries.at(-1)?.start ?? -1) || entries.length >= 300) return [];
      const label = match[4].replace(/[\s=]+$/u, '').replace(/^\d{1,3}[.)]\s*/u,'');
      const credit = label.match(/^(.{1,100}?)\s+[-–—－]\s+(.{1,160})$/u);
      entries.push({start, artist:credit?.[1].trim(),title:credit?.[2].trim()});
    }
    return entries.filter(row=>row.artist && row.title).length >= 2 ? entries : [];
  }
  function currentSong(entries, position, duration) {
    const index = entries.findLastIndex(entry=>entry.start <= position);
    const row = entries[index];
    if (!row?.artist || !row.title) return null;
    const end = entries[index+1]?.start ?? duration;
    if (position >= end || end > duration || end-row.start < 30 || end-row.start > 1200) return null;
    return { ...row, end };
  }
  globalThis.KtvYouTubeCategory = { readCategory, readVideoTitle, isMusicCategory, songChapters, currentSong };
})();
