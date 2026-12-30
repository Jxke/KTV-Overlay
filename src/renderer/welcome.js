if (new URLSearchParams(location.search).get('welcome') === '1') showWelcome();

function showWelcome() {
  const host = document.createElement('div');
  host.id = 'welcome';
  const root = host.attachShadow({mode: 'open'});
  root.innerHTML = `
    <link rel="stylesheet" href="welcome.css">
    <dialog aria-labelledby="title">
      <header>
        <b>KTV OVERLAY</b>
        <h1 id="title"><span lang="zh-Hant">歡迎光臨</span>Your first song</h1>
        <img src="notes.svg" alt="">
      </header>
      <article>
        <section><b>01</b><p><strong>Play a song</strong>Open YouTube or Spotify. Lyrics appear when KTV finds a timed match.</p></section>
        <section><b>02</b><p><strong>Move the lyrics</strong>Press Ctrl + Shift + K and drag both lines together. Double-click to let clicks pass through again.</p></section>
        <section><b>03</b><p><strong>Keep singing</strong>Close Settings when you’re ready. Click the KTV icon by the clock to change the style or timing.</p></section>
        <small>Song titles and artists go to online catalogs. Chrome audio matching is off by default. If you turn it on, audio stays on this PC.</small>
        <footer><button id="demo">Try a demo</button><button id="start" autofocus>Choose a style</button></footer>
      </article>
    </dialog>`;
  document.body.append(host);
  const dialog = root.querySelector('dialog');
  if (window.ktv.isMac) {
    const steps = root.querySelectorAll('section p');
    steps[0].querySelector('strong').textContent = 'Pair your browser';
    steps[0].lastChild.textContent = 'Choose Pair browser, then follow the steps for YouTube or Spotify Web in Chrome or Edge.';
    steps[1].lastChild.textContent = 'Press ⌘ + Shift + K to drag both lines together. Double-click when you’re done.';
    steps[2].lastChild.textContent = 'Choose Settings from the KTV menu bar icon to change the style or timing.';
    root.querySelector('small').textContent = 'Song titles and artists go to online catalogs. Audio matching and Spotify desktop detection are available on Windows only.';
    root.querySelector('#start').textContent = 'Pair browser';
  }
  dialog.addEventListener('close', () => host.remove(), {once:true});
  root.querySelector('#start').onclick = () => {
    dialog.close();
    if (window.ktv.isMac) document.getElementById('setup-open').click();
  };
  root.querySelector('#demo').onclick = () => {
    dialog.close();
    window.ktv.toggleDemo();
  };
  dialog.showModal();
}
