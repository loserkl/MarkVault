; Custom NSIS hooks for MarkVault Windows installer/uninstaller.
; Fixes upstream electron-builder issues on Windows:
; 1. Default PowerShell $INSTDIR matching can break on Chinese paths, can
;    accidentally match the running setup.exe itself, and fails when MarkVault
;    is resident in the system tray (keepInTrayOnClose).
; 2. Ensures ReadOnly attributes on an existing uninstaller are cleared and
;    cleanly removes MarkVault auto-launch registry entries on full uninstall.

!macro customCheckAppRunning
  Push $R0
  Push $R1
  Push $R2
  Push $R3

  StrCpy $R1 0
  StrCpy $R3 0

  mv_check_loop:
    ; Match strictly by MarkVault.exe image name for current user (immune to Chinese $INSTDIR and never matches setup.exe)
    nsExec::Exec `"$SYSDIR\cmd.exe" /C tasklist /FI "USERNAME eq %USERNAME%" /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
    Pop $R0
    ${If} $R0 != 0
      Goto mv_app_stopped
    ${EndIf}

    StrCpy $R3 1
    IntOp $R1 $R1 + 1
    DetailPrint "$(appClosing)"

    ${If} $R1 == 1
      ; First pass: try graceful close so renderer can flush pending edits cleanly
      nsExec::Exec `"$SYSDIR\cmd.exe" /C taskkill /IM "${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%"`
      Pop $R2
      Sleep 350
    ${EndIf}

    ; Re-check; if still alive (e.g. resident in system tray), force-close process tree
    nsExec::Exec `"$SYSDIR\cmd.exe" /C tasklist /FI "USERNAME eq %USERNAME%" /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
    Pop $R0
    ${If} $R0 == 0
      nsExec::Exec `"$SYSDIR\cmd.exe" /C taskkill /F /T /IM "${APP_EXECUTABLE_FILENAME}" /FI "USERNAME eq %USERNAME%"`
      Pop $R2
      Sleep 450
    ${EndIf}

    ; Final check for this iteration
    nsExec::Exec `"$SYSDIR\cmd.exe" /C tasklist /FI "USERNAME eq %USERNAME%" /FI "IMAGENAME eq ${APP_EXECUTABLE_FILENAME}" /FO CSV /NH | "$SYSDIR\findstr.exe" /B /I /C:"\"${APP_EXECUTABLE_FILENAME}\""`
    Pop $R0
    ${If} $R0 != 0
      Goto mv_app_stopped
    ${EndIf}

    ${If} $R1 < 3
      Sleep 400
      Goto mv_check_loop
    ${EndIf}

    ; Only prompt if still running after 3 retries (e.g. elevated process) and not silent
    ${IfNot} ${Silent}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "$(appCannotBeClosed)" /SD IDCANCEL IDRETRY mv_retry_reset
      Quit
      mv_retry_reset:
        StrCpy $R1 0
        Goto mv_check_loop
    ${EndIf}

  mv_app_stopped:
    ; Clear ReadOnly attribute on existing uninstaller (do not delete — uninstallOldVersion may still invoke it)
    ${If} ${FileExists} "$INSTDIR\${UNINSTALL_FILENAME}"
      SetFileAttributes "$INSTDIR\${UNINSTALL_FILENAME}" NORMAL
    ${EndIf}
    ; Only wait for OS handle release if we actually terminated a running MarkVault.exe
    ${If} $R3 == 1
      Sleep 250
    ${EndIf}

  Pop $R3
  Pop $R2
  Pop $R1
  Pop $R0
!macroend

!macro customUnInstall
  ; Remove any auto-launch entry created by MarkVault on full uninstall (preserves user vault & %APPDATA% data)
  ${IfNot} ${isUpdated}
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "MarkVault"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "com.markvault.app"
  ${EndIf}
!macroend
