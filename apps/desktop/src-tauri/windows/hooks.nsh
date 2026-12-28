; An AI tool keeps nightdog.exe open while its MCP server runs, and Windows cannot replace or delete a file in use (plan 0087).
!macro STOP_SIDECAR
  nsExec::Exec 'taskkill /F /T /IM nightdog.exe'
  Pop $0 ; not running is fine
  Sleep 500
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro STOP_SIDECAR
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro STOP_SIDECAR
!macroend
