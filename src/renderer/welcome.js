if (new URLSearchParams(location.search).get('welcome') === '1') showWelcome();

function showWelcome() {
  const host = document.createElement('div');
  host.id = 'welcome';
  const root = host.attachShadow({mode: 'open'});
  root.innerHTML = `
    <style>
      * {box-sizing:border-box}
      dialog {padding:0; width:min(438px, 94vw); max-height:94vh; border:1px solid #64513a;
        border-radius:14px; background:#201d1b; color:#fff5dd; font:14px/1.48 "Segoe UI",sans-serif;
        box-shadow:0 22px 90px #0009}
      dialog::backdrop {background:#0c0a08df}
      header {position:relative; isolation:isolate; overflow:hidden; padding:28px 26px;
        background:linear-gradient(120deg,#4e2022,#301d1a 53%,#8e6028);border-bottom:1px solid #765233}
      header::before {content:""; position:absolute;z-index:-1; width:240px;height:240px;top:-35px;right:-90px;
        border-radius:50%;background:radial-gradient(circle,#f9cd71 0 3%,#982e25 3.4% 16%,#eab155 16.4% 17%,transparent 17.4%),
        conic-gradient(from 30deg,#0000 20%,#ccba982e,#0000 32% 70%,#ccba9833,#0000 84%),
        repeating-radial-gradient(circle,#171515 0 2px,#282323 2.2px 3px);
        box-shadow:0 0 0 1px #c5984b55,0 4px 20px #100b07}
      header b {font-size:11px;letter-spacing:.22em;color:#f1c981}
      h1 {font:700 34px/1.12 Georgia,serif;letter-spacing:-1px;max-width:260px;margin:14px 0 0}
      article {padding:4px 26px 24px}
      p {color:#d5cdc1;margin:0}
      section {padding:16px 0; display:grid;grid-template-columns:26px auto;gap:8px}
      section + section {border-top:1px solid #41382f}
      section b {color:#e8bc70;font:italic 19px Georgia,serif}
      strong {display:block;color:#fff7e7;margin-bottom:3px;font-size:15px}
      footer {display:flex;gap:10px;margin-top:12px}
      button {font:600 14px "Segoe UI",sans-serif;padding:11px 15px;border:1px solid #75634c;border-radius:7px;
        color:inherit;background:#2d2722;cursor:pointer;flex:1}
      button:hover {filter:brightness(1.12)}
      #start {background:#e6bd68;color:#211811;border-color:#f2cb80}
      button:focus-visible {outline:2px solid #fff;outline-offset:3px}
      small {display:block;color:#b6ab9d;font-size:12px}
    </style>
    <dialog aria-labelledby="title">
      <header><b>KTV OVERLAY</b><h1 id="title">Your first song</h1></header>
      <article>
        <section><b>01</b><p><strong>Play music</strong>Start a song on YouTube in Chrome or in Spotify. Lyrics appear when KTV finds a timed match.</p></section>
        <section><b>02</b><p><strong>Move the lyrics together</strong>Press Ctrl + Shift + K, drag the words, then press the shortcut again to let clicks pass through.</p></section>
        <section><b>03</b><p><strong>Find KTV by the clock</strong>Close Settings to keep singing. Click KTV in the Windows tray to change styles or timing.</p></section>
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
