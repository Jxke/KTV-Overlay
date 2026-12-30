# macOS release checklist

The renderer, local browser bridge, catalogs, timing, and pronunciation code are shared. The Windows installer and process capture worker are platform-specific. No macOS build has been tested.

1. Build from a clean checkout on a Mac with npm ci. Use the native Electron distribution for each target. Add an ICNS app icon and an electron-builder mac DMG target. Start with Apple Silicon and run a separate Intel build if required.
2. Verify menu bar sizing at 1x and 2x, Dock hiding, Settings focus, transparent click-through and moving between displays. Test Mission Control, Spaces, full-screen Chrome, wake, multi-display and Command shortcuts. Update Ctrl labels and remove Windows-only instructions on macOS.
3. Test pairing from the installed Applications folder and browser refresh. Check local storage, saved preferences, page seeking and audio-independent timed captions. Verify Chrome and Spotify Web separately.
4. Keep Chrome audio alignment disabled until a Mac capture backend can select intended audio, obtain the necessary consent, and stop reliably. Test permission refusal and revocation. Do not sample other apps as a fallback. Review https://www.electronjs.org/docs/latest/api/desktop-capturer
5. Sign with Developer ID, notarize, staple and test a downloaded DMG on a clean Mac. See https://www.electronjs.org/docs/latest/tutorial/code-signing
