if (new URLSearchParams(location.search).get('welcome') === '1') showWelcome();

function showWelcome() {
  const host = document.createElement('div');
  host.id = 'welcome';
  const root = host.attachShadow({mode: 'open'});
  root.innerHTML = `
    <style>
      * {box-sizing:border-box}
      dialog {
        padding: 0; width: min(448px, 94vw); max-height: 94vh;
        border: 1px solid #9dafdc; border-radius: 9px; color: #152951;
        background: linear-gradient(120deg,#f9fcff,#e5edf9);
        font: 14px/1.45 "Segoe UI",sans-serif; box-shadow: 0 16px 65px #02082896;
      }
      dialog::backdrop { background: #071133bf; backdrop-filter: blur(4px); }
      header {
        position: relative; padding: 18px 25px 17px; color: white; text-shadow: 1px 2px 3px #080a43b8;
        background: #12297e url(airwaves.svg) center / cover;
        border-bottom: 2px solid white; box-shadow: 0 1px #a0aed0;
      }
      header img { position: absolute; top: 8%; right: 5%; width: 114px; height: 114px; }
      header b { font-size: 11px; letter-spacing: .24em; color: #c6e9ff; }
      h1 { margin: 5px 0 0; font-size: 19px; font-weight: 550; }
      h1 span {
        display: block; font: 900 36px/1.35 "Microsoft JhengHei",sans-serif; letter-spacing: .19em;
        background: linear-gradient(#fff 30%,#d5e1ff 47%,#98adeb 51%,#fff 79%);
        background-clip: text; color: transparent; -webkit-text-stroke: .65px white;
        text-shadow: none; filter: drop-shadow(1px 2px #272563) drop-shadow(1px 2px 1px #060932);
      }
      article { padding: 4px 24px 22px; }
      p { color: #354768; margin: 0; }
      section { padding: 14px 0; display: grid; grid-template-columns: 30px auto; gap: 10px; }
      section + section { border-top: 1px solid #c1cfe0; box-shadow: inset 0 1px white; }
      section b {
        font: italic 700 19px/1.25 Arial,sans-serif; letter-spacing: -.03em;
        color: #2f4da8; text-shadow: 0 1px white;
      }
      strong { display: block; color: #132d5b; margin-bottom: 3px; font-size: 15px; }
      footer { display: flex; gap: 12px; margin-top: 18px; }
      button {
        font: 600 14px "Segoe UI",sans-serif; padding: 10px 12px;
        border: 1px solid #849abb; border-radius: 6px; color: #152e60; cursor: pointer; flex: 1;
        background: var(--silver); box-shadow: inset 0 1px #ffffff8f, 0 1px 1px #32467d47;
      }
      #start { background: var(--blue); color: white; border-color: #123a8f; text-shadow: 0 1px #0b276d; }
      button:hover { border-color: #1c46b4; box-shadow: inset 0 0 0 1px #bdd7ff, 0 1px 3px #4055884d; }
      button:focus-visible { outline: 2px solid #2853bc; outline-offset: 3px; }
      small { display: block; color: #465b79; font-size: 12px; }
    </style>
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
  dialog.addEventListener('close', () => host.remove(), {once:true});
  root.querySelector('#start').onclick = () => dialog.close();
  root.querySelector('#demo').onclick = () => {
    dialog.close();
    window.ktv.toggleDemo();
  };
  dialog.showModal();
}
