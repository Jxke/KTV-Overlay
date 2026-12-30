; Show a single per-user install choice. The dedicated app folder keeps the
; uninstaller away from unrelated files such as local lyric collections.
!macro customInstallMode
  !ifndef BUILD_UNINSTALLER
    StrCpy $isForceCurrentInstall "1"
  !endif
!macroend

!macro customWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "Install KTV Overlay"
  !define MUI_WELCOMEPAGE_TEXT "Show lyrics over your desktop while music plays on YouTube or Spotify.$\r$\n$\r$\nSetup adds KTV Overlay to your Start menu and includes the audio model for optional timing adjustments.$\r$\n$\r$\nYou can get started without a browser extension. Audio matching stays off until you enable it in Settings."
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW KtvWelcomeShow
  !insertmacro MUI_PAGE_WELCOME

  Function KtvWelcomeShow
    GetDlgItem $0 $HWNDPARENT 1
    SendMessage $0 ${WM_SETTEXT} 0 "STR:$(^InstallBtn)"
  FunctionEnd
!macroend

!macro customFinishPage
  !define MUI_FINISHPAGE_TITLE "KTV Overlay is ready"
  !define MUI_FINISHPAGE_TEXT "Click the KTV icon near the clock to open Settings. If the icon is hidden, look under the arrow next to the clock."
  !define MUI_FINISHPAGE_RUN
  !define MUI_FINISHPAGE_RUN_TEXT "Open KTV Overlay settings"
  !define MUI_FINISHPAGE_RUN_FUNCTION KtvOpenSettings
  ; Modern UI's second checkbox supports an arbitrary action on Finish.
  !define MUI_FINISHPAGE_SHOWREADME
  !define MUI_FINISHPAGE_SHOWREADME_TEXT "Create a desktop shortcut"
  !define MUI_FINISHPAGE_SHOWREADME_NOTCHECKED
  !define MUI_FINISHPAGE_SHOWREADME_FUNCTION KtvCreateShortcut
  !define MUI_PAGE_CUSTOMFUNCTION_SHOW KtvFinishShow
  !insertmacro MUI_PAGE_FINISH

  Function KtvOpenSettings
    ${StdUtils.ExecShellAsUser} $0 "$appExe" "open" "--settings"
  FunctionEnd

  Function KtvFinishShow
    ${If} ${FileExists} "$newDesktopLink"
    ${OrIf} ${isNoDesktopShortcut}
      ShowWindow $mui.FinishPage.ShowReadme ${SW_HIDE}
    ${EndIf}
  FunctionEnd

  Function KtvCreateShortcut
    IfFileExists "$newDesktopLink" done
    SetOutPath "$INSTDIR"
    ClearErrors
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    IfErrors done
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
    ${StdUtils.HashFile} $0 "SHA2-256" "$newDesktopLink"
    StrLen $1 $0
    ${If} $1 == 64
      WriteRegStr HKCU "Software\KTV Overlay\Setup" "DesktopHash" "$0"
    ${EndIf}
    done:
  FunctionEnd
!macroend

; Keep shortcut ownership across upgrades, even though electron-builder
; replaces its own uninstall registry key when it removes the old version.
!macro customUnInstall
  ${IfNot} ${isKeepShortcuts}
    ReadRegStr $0 HKCU "Software\KTV Overlay\Setup" "DesktopHash"
    ${If} $0 != ""
    ${AndIf} ${FileExists} "$oldDesktopLink"
      ${StdUtils.HashFile} $1 "SHA2-256" "$oldDesktopLink"
      ${If} $0 == $1
        WinShell::UninstShortcut "$oldDesktopLink"
        Delete "$oldDesktopLink"
      ${EndIf}
    ${EndIf}
    DeleteRegValue HKCU "Software\KTV Overlay\Setup" "DesktopHash"
    DeleteRegKey /ifempty HKCU "Software\KTV Overlay\Setup"
    DeleteRegKey /ifempty HKCU "Software\KTV Overlay"
  ${EndIf}
!macroend
