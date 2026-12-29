; What Tauri's installer lets us change without a copy of its template (plan 0087).

; The look and the texts.
SetFont "Segoe UI" 9
!define MUI_WELCOMEPAGE_TITLE "Install Nightdog"
!define MUI_WELCOMEPAGE_TEXT "Nightdog is installed for your account only, so you need no administrator password.$\r$\n$\r$\nClick Next to continue."
!define MUI_DIRECTORYPAGE_TEXT_TOP "This folder is fine for most people. Click Next to install Nightdog."
!define MUI_CUSTOMFUNCTION_GUIINIT InstallOverOlder

!macro NSIS_HOOK_PREFINISHPAGE
  !undef MUI_FINISHPAGE_NOAUTOCLOSE ; no page that only says that it is ready; after an error it still stays open
  !define MUI_FINISHPAGE_TITLE "Nightdog is installed"
  !define MUI_FINISHPAGE_TEXT "You find it in the Start menu."
  !define MUI_FINISHPAGE_RUN_TEXT "Open Nightdog"

  ; Over an older version, choose installing over it and not removing it first. Here, because Tauri's variables exist by now.
  Function InstallOverOlder
    ReadRegStr $0 SHCTX "${UNINSTKEY}" "DisplayVersion"
    ${If} $0 != ""
      nsis_tauri_utils::SemverCompare "${VERSION}" $0
      Pop $0
      ${IfThen} $0 = 1 ${|} StrCpy $ReinstallPageCheck 2 ${|}
    ${EndIf}
  FunctionEnd
!macroend

; An AI tool keeps nightdog.exe open while its MCP server runs, and Windows cannot replace or delete a file in use.
!macro STOP_SIDECAR
  nsExec::Exec '"$SYSDIR\taskkill.exe" /F /T /IM nightdog.exe'
  Pop $0 ; not running is fine
  Sleep 500
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro STOP_SIDECAR
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro STOP_SIDECAR
!macroend
