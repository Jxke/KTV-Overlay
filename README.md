<h1 align="center">KTV Overlay</h1>

<p align="center">
  Sing along to YouTube and Spotify with timed lyrics that float over your desktop.
</p>

<p align="center">
  <a href="https://github.com/Jxke/KTV-Overlay/releases/latest"><strong>Download KTV Overlay</strong></a> &nbsp;·&nbsp;
  <a href="#your-first-song">Get started</a> &nbsp;·&nbsp;
  <a href="#controls">Controls</a> &nbsp;·&nbsp;
  <a href="#troubleshooting">Troubleshooting</a> &nbsp;·&nbsp;
  <a href="#run-from-source">Run from source</a>
</p>

<p align="center">
  <img src="docs/images/styles.png" width="828" alt="The same two lines of Chinese lyrics with pinyin in Classic indigo and red, Golden amber and bronze, and Neon cyan and pink">
</p>

## Choose a download

Find installers and SHA-256 checksums in [GitHub Releases](https://github.com/Jxke/KTV-Overlay/releases). Only download a version that lists your platform.

| Platform | Installer | Playback |
| --- | --- | --- |
| Windows x64 | `Setup` file ending in `.exe` | Windows media detection for Chrome, Edge and Spotify desktop. Browser pairing is optional. |
| Apple silicon Mac · preview | `mac-arm64.dmg` | YouTube and Spotify Web via the browser bridge |
| Intel Mac · preview | `mac-x64.dmg` | YouTube and Spotify Web via the browser bridge |

Windows setup is unsigned. The Mac preview uses local ad hoc signing and has no Apple notarization. Your operating system may block the app. The Mac build excludes the Windows audio model, media reader and Python runtime.

## Your first song

<img align="right" src="docs/images/settings.png" width="304" alt="Lyric settings with a live preview, style presets, pronunciation toggle, text size and line spacing">

1. **Windows** · Run `KTV-Overlay-Setup-0.5.2-x64.exe` and choose **Install**. Leave **Open KTV Overlay settings** checked when you finish. Setup includes the audio tools and timing model.
2. **Mac** · Open the disk image, drag KTV Overlay into Applications and open the app. Choose **Pair browser**. Use Chrome or Edge with YouTube or Spotify Web.
3. Choose **Try a demo** on the [welcome screen](docs/images/welcome.png) for a 12-second preview. Replay it anytime with **Preview overlay**.
4. Play a song on **YouTube** or **Spotify Web** in Chrome or Edge, or use the **Spotify desktop app** on Windows. When Windows reports a supported track, KTV searches online and shows lyrics if it finds a timed match. On Windows you can start without the extension.

### Make it yours

Choose **Classic**, **Golden** or **Neon**. Adjust the colors, typeface, size and spacing, and show one to four lines. For the look of old karaoke videos, select **TV Serif** under **Typeface**. Turn on **Pronunciation** to see Mandarin pinyin, Japanese romaji, Korean romanization or Thai RTGS above the words. KTV generates missing readings on your PC.

<br clear="right">

## Controls

Clicks normally pass through the lyrics to the window underneath. Closing Settings leaves KTV running. On Mac, use **Command** in place of **Ctrl** and find KTV in the menu bar.

| Action | How |
| --- | --- |
| Show or hide lyrics | <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>O</kbd> |
| Move all lines together | Press <kbd>Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>K</kbd>, drag a line, then press the shortcut again or double-click the lyrics. |
| Reopen Settings | Click the KTV icon near the Windows clock. Check the hidden icons if needed. |
| Exit | Right-click the KTV icon and choose **Quit**. |

## Finding lyrics

KTV searches Karaoke Mugen and LRCLIB, and can also check KuGou for Chinese and Japanese songs. It prefers word timestamps when available. If a file only marks the start of each line, KTV estimates how quickly to highlight the words.

<details>
<summary><strong>Pair Chrome or Edge for captions and playback timing</strong></summary>

The optional bridge follows YouTube’s video clock and estimates Spotify Web progress from the player controls. When a timed match is missing, it can use YouTube captions or the active line in Spotify Web’s Lyrics view.

1. In KTV, open **Advanced settings → Optional browser captions and precise timing → Open extension folder**.
2. Open `chrome://extensions` or `edge://extensions`. Turn on **Developer mode**, choose **Load unpacked** and select that folder.
3. Open **KTV Overlay Bridge → Details → Extension options**. Copy the bridge address and private pairing token from KTV into the matching fields and choose **Save pairing**.
4. When you see **Paired with KTV**, refresh your music tab and play the song.

For YouTube mixes with timestamped song credits, the bridge can follow each chapter separately. Each song gets its own timing correction.

</details>

<details>
<summary><strong>Import timed lyrics or connect a karaoke library</strong></summary>

While the song plays, choose **Advanced settings → Lyrics → Import timed lyrics**. A manual import takes priority for that recording. Use a file timed to the same edit of the song.

For a collection, open **Advanced settings → Local karaoke library → Choose folder**. Name files like `Artist - Title.lrc` or use a YouTube video ID for a specific upload. KTV checks the folder and two levels of subfolders.

| Format | Timing |
| --- | --- |
| [UltraStar](examples/original-demo-ultrastar.txt) `.txt` | Note intervals, BPM and gap |
| Karaoke `.ass`, `.ssa` | Syllable durations |
| `.lrc` | Line starts |
| `.json` | Line or token times in seconds, with optional readings |

Overlapping voices, UltraStar `#RELATIVE` and ASS `\kt` timing are unsupported.

For JSON, supply either line text or individual tokens. To preserve word timing, give every token a start and end time.

```json
{
  "title": "Moonlight",
  "artist": "KTV Demo",
  "lines": [
    {
      "start": 2,
      "end": 3.5,
      "tokens": [
        { "text": "月", "reading": "yuè", "start": 2, "end": 2.8 },
        { "text": "光", "reading": "guāng", "start": 2.8, "end": 3.5 }
      ]
    }
  ]
}
```

To add your own readings to existing lyrics, paste alternating lyric and pronunciation lines under **Lyrics**. Choose **Preview matches** before applying them.

</details>

## Troubleshooting

Start in **Settings → Playback and timing**.

| Symptom | What to try |
| --- | --- |
| No song detected | Try **Recognize plain browser titles** if album details are missing. This can send titles and artist names from other browser sites to lyric services. |
| Wrong song | Open **Correct song title or artist**, edit the details and choose **Search and remember**. |
| No lyrics | Choose **Retry lookup**. Some recordings have no timed match. Try browser captions or import a matching file. |
| Lyrics consistently early or late | Open **Sync a line manually**, select a line and click **This line starts now** as you hear it begin. KTV saves the correction for that recording. |
| Lyrics drift as the song plays | Look for lyrics timed to your version. One offset cannot fix tempo changes or cuts in the middle of a song. |

**Auto-sync with Chrome audio** can estimate a timing correction during playback. Close other audible Chrome tabs first. Manual corrections take priority. Choose **Reset timing for this recording** to clear both and try again.

## Privacy

- **Online searches** can send the title, artist and duration to lyric catalogs. Automatic singer colors use artist names to look up credits on Wikidata. Optional providers include LrcShare with an API key and lrc.red with a public contact email sent on requests.
- **Chrome audio matching** is off by default. When enabled, KTV processes up to four 18-second samples per attempt on your PC, including other audible Chrome tabs. It never uses the microphone. KTV discards audio and recognized words and saves the timing correction.
- **Local storage** includes preferences, cached lyrics and pairing details in your desktop profile. The desktop encrypts pairing tokens and API keys using system storage when available. Session-only pairing is used if storage is unavailable. The extension stores its pairing token in local browser storage. The bridge sends playback details and available captions to KTV on this PC. Keep the pairing token and settings backups private.

## Run from source

Use Node.js 24 with npm. In PowerShell on Windows run the following from the repository root. On Mac use `npm` in place of `npm.cmd`.

```powershell
npm.cmd ci --ignore-scripts
npm.cmd run electron:install
npm.cmd test
npm.cmd start
```

The [installation guide](INSTALL.md) covers updates, uninstalling, setting up Python 3.11 for local audio matching and building the Windows installer with `npm.cmd run pack`.
