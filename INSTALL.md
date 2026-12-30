# KTV Overlay for Windows

## Install and play your first song

1. On a 64-bit Windows PC, double-click **KTV-Overlay-Setup-0.5.0-x64.exe**. Setup includes the app, its audio tools and the timing model. You can get started without installing Python, Node.js or a browser extension.
2. Choose **Install**. Setup adds **KTV Overlay** to your Start menu for your Windows account. The audio model is large, so this may take a few minutes.
3. Leave **Open KTV Overlay settings** checked and choose **Finish**. You can add a desktop shortcut here if one does not already exist. Setup keeps existing shortcuts, including any that launch a development copy. Use **Start → KTV Overlay** to open the installed app.
4. In the first song guide, choose **Try a demo** to see sample lyrics or **Choose a style** to adjust the look. Then play a song on YouTube or Spotify Web. KTV looks for matching lyrics online when Windows reports a supported track.

Closing Settings leaves KTV running. Click its icon near the clock to reopen Settings. You may need to expand the hidden icons. Right-click the icon and choose **Quit** to exit. **Ctrl+Shift+O** shows or hides lyrics. **Ctrl+Shift+K** switches between moving the overlay and clicking through it.

## Playback and privacy

- **No song detected?** Open **Playback and timing**. For tracks missing music details, **Recognize plain browser titles** can help. This also allows short titles and artist names from other browser tabs to reach lyric services.
- **No lyrics?** Check the track details and choose **Retry lookup**. For browser captions and more precise playback timing, open **Advanced settings → Optional browser captions and precise timing** and follow the pairing instructions. Keep the pairing token private. Some recordings have no timed lyrics.
- **Lyrics out of time?** Under **Playback and timing**, turn on **Auto-sync with Chrome audio** for optional local matching. It checks short samples of Chrome audio, including other audible tabs. It uses no microphone, discards audio and recognized words, and saves timing corrections. Close other audible tabs for best results. You can also sync a line manually when timed lyrics are available.

KTV may send song titles, artists and track duration to online catalogs. Preferences, pairing details and cached lyrics stay in your Windows profile.

## Update or uninstall

Quit KTV before running a newer installer. To remove the app, open **Windows Settings → Apps → Installed apps**, find **KTV Overlay** and choose **Uninstall**. Your saved settings and local lyrics remain. If you installed the optional browser bridge, remove it separately under **Manage extensions** in your browser.

## Build from source (developers)

From a clean checkout on Windows x64, install Node.js 22 or later with npm, 64-bit Python 3.11 and the Windows Python launcher. Run these commands in PowerShell from the repository root. The first build downloads Electron, Python packages, the multilingual Whisper small model and packaging tools.

~~~powershell
npm.cmd ci
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/Install-AudioSync.ps1
powershell.exe -NoProfile -ExecutionPolicy Bypass -File scripts/Build-PortableAudio.ps1
npm.cmd test
npm.cmd run pack
~~~

The audio scripts prepare a private environment and verify the model downloads before assembling the runtime under **.local/portable-audio-lean**. Reuse this directory for later builds. To rebuild the runtime, move the previous output aside first. To use an existing full runtime instead, set **$env:KTV_AUDIO_RUNTIME = 'portable-audio'** in the current PowerShell session before packing.

**npm.cmd run pack:check** verifies the selected runtime with synthetic audio and offline model inference. **npm.cmd run pack** includes that check and writes the x64 setup executable to **dist**. Distribute the single setup executable. Builds without a configured Windows code-signing certificate are unsigned and Windows may display a publisher warning.
