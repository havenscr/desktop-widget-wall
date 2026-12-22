; NSIS installer hooks for Ridgeline (config tauri.conf.json).
;
; Ridgeline was called "Widget Wall 2" while it was built. The installer keys its install
; folder, uninstall entry, shortcuts and sign-in Run value by the product name, so the new
; name would otherwise install beside the old one. Before Ridgeline is installed, this
; removes the old "Widget Wall 2" install through its own uninstaller, found through its own
; registry key. The identifier is unchanged, so the settings, keys file, sign-in tokens and
; web view storage (all keyed by the identifier) are never touched: the old uninstaller is
; run silently and in update mode, which skips its "delete app data" step.
;
; If the old product is not installed, or anything about it looks unexpected, nothing is
; done. If the old uninstall fails, or the old uninstall entry is still there afterwards, one
; message says so, the old install is left exactly as it was, and Ridgeline still installs.
;
; This replaces an old setup.exe install with the new setup.exe. An old MSI install is
; replaced by the new MSI through the pinned upgrade code instead; the two kinds do not
; replace each other.

;
; Upgrading Ridgeline itself. Cause of the old loss: on an upgrade the installer's "Already
; Installed" page picks "Uninstall before installing" by default and then runs the installed
; uninstall.exe without /UPDATE, which deletes the sign-in Run value and offers the box that
; deletes the app data. Read from Tauri CLI 2.13.1, nsis/includes/pages/reinstall.nsh
; (PageLeaveReinstall) and nsis/installer.nsi (Section Uninstall): check both again when the
; CLI is updated. The fix is that an upgrade never shows that page, so the new files go over
; the old ones, as a silent upgrade always did. Installing the same version again, going back
; to an older one, replacing an MSI and a real uninstall all keep Tauri's own behaviour.
;
; An upgrade into another folder installs there first and takes the old copy away only after
; that. A new folder that cannot be written stops the install before anything changes: a silent
; run would otherwise skip the files and still register a program that is not there. It deletes
; the old program itself and does not run the old uninstaller, which would delete the uninstall
; entry the new copy has just written.

Var RidgelineOldDir
Var RidgelineOldRun
; The folder of the installed Ridgeline, only when an upgrade goes to another folder; emptied
; again when the old program turns out to be still there afterwards.
Var RidgelineMovedDir
; 1 when the install folder did not exist before this run.
Var RidgelineNewDir

; Runs once before the first page, never in a silent install (which has no pages to skip).
!define MUI_CUSTOMFUNCTION_GUIINIT RidgelineSkipReinstallPage

; Tauri inserts this macro after its own defines and variables, which the function needs.
!macro NSIS_HOOK_PREFINISHPAGE
  !if "${INSTALLMODE}" != "currentUser"
    !error "RidgelineSkipReinstallPage only works for a per-user install"
  !endif

  Function RidgelineSkipReinstallPage
    Push $0
    ReadRegStr $0 SHCTX "${UNINSTKEY}" "UninstallString"
    ${If} $0 != ""
      ; The same comparison the page makes: 1 means this installer is newer.
      ReadRegStr $0 SHCTX "${UNINSTKEY}" "DisplayVersion"
      nsis_tauri_utils::SemverCompare "${VERSION}" "$0"
      Pop $0
      ${If} $0 = 1
        ; The page skips itself when it finds no install through SHCTX. An upgrade points SHCTX
        ; at the machine-wide keys, where a per-user install never is, until the files are
        ; copied (NSIS_HOOK_PREINSTALL sets it back). Nothing reads SHCTX in between.
        SetShellVarContext all
      ${EndIf}
    ${EndIf}
    Pop $0
  FunctionEnd

  ; Runs before the template's sections, whose first step makes the install folder.
  Section
    ${IfNot} ${FileExists} "$INSTDIR\*.*"
      StrCpy $RidgelineNewDir 1
    ${EndIf}
  SectionEnd
!macroend

; Deletes one shortcut of the old product, only if it exists and points at the old exe.
; In update mode the old uninstaller skips its own shortcut removal, so this does it.
!macro RidgelineRemoveOldShortcut shortcut
  ${If} ${FileExists} "${shortcut}"
    !insertmacro IsShortcutTarget "${shortcut}" "$RidgelineOldDir\${MAINBINARYNAME}.exe"
    Pop $3
    ${If} $3 = 1
      Delete "${shortcut}"
    ${EndIf}
  ${EndIf}
!macroend

; Points one shortcut at the new folder, only if it exists and points at the program left behind.
!macro RidgelineMoveShortcut shortcut
  ${If} ${FileExists} "${shortcut}"
    !insertmacro IsShortcutTarget "${shortcut}" "$RidgelineMovedDir\${MAINBINARYNAME}.exe"
    Pop $3
    ${If} $3 = 1
      !insertmacro SetShortcutTarget "${shortcut}" "$INSTDIR\${MAINBINARYNAME}.exe"
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  ; Back to the current user before anything is written (see RidgelineSkipReinstallPage).
  !insertmacro SetContext

  Push $0
  Push $1
  Push $2
  Push $3

  ; An upgrade into another folder: remember the old one. Read here, before the new entry
  ; replaces it; NSIS_HOOK_POSTINSTALL does the rest. First of all, because it can stop the run.
  StrCpy $RidgelineMovedDir ""
  ReadRegStr $0 SHCTX "${UNINSTKEY}" "UninstallString"
  ReadRegStr $1 SHCTX "${MANUPRODUCTKEY}" ""
  ReadRegStr $2 SHCTX "${UNINSTKEY}" "DisplayVersion"
  nsis_tauri_utils::SemverCompare "${VERSION}" "$2"
  Pop $2
  ${If} $2 = 1
  ${AndIf} $1 != ""
  ${AndIf} $1 != $INSTDIR
  ${AndIf} $0 == "$\"$1\uninstall.exe$\""
  ${AndIf} ${FileExists} "$1\uninstall.exe"
    StrCpy $RidgelineMovedDir "$1"
    ; Prove that the new folder takes files, while nothing is changed yet.
    ClearErrors
    GetTempFileName $2 "$INSTDIR"
    FileOpen $3 "$2" w
    FileWrite $3 "probe"
    FileClose $3
    StrCpy $0 "writable"
    ${If} ${Errors}
      StrCpy $0 "failed"
    ${EndIf}
    Delete "$2"
    ; Step out of the folder, and take it away if it is new, so a stop here leaves nothing.
    SetOutPath "$TEMP"
    ${If} $RidgelineNewDir = 1
      RMDir "$INSTDIR"
    ${EndIf}
    ${If} $0 == "failed"
      DetailPrint "Cannot write to $INSTDIR. ${PRODUCTNAME} was not changed and is still in $RidgelineMovedDir"
      SetErrorLevel 2
      Abort
    ${EndIf}
    ; Tauri's own check for the running app looks in the new folder only. This one asks first,
    ; and closes the app without asking in a silent or passive run. It overwrites $0 to $3.
    !insertmacro CheckIfAppIsRunning "$RidgelineMovedDir\${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    SetOutPath "$INSTDIR"
  ${EndIf}

  StrCpy $RidgelineOldDir ""
  StrCpy $RidgelineOldRun ""

  ; $0 is the old uninstall command, $1 the old install folder, both written by the old installer.
  ReadRegStr $0 SHCTX "Software\Microsoft\Windows\CurrentVersion\Uninstall\Widget Wall 2" "UninstallString"
  ReadRegStr $1 SHCTX "Software\${MANUFACTURER}\Widget Wall 2" ""

  ; Only when the command is exactly the quoted uninstall.exe inside that folder, and it exists.
  ${If} $0 != ""
  ${AndIf} $1 != ""
  ${AndIf} $0 == "$\"$1\uninstall.exe$\""
  ${AndIf} ${FileExists} "$1\uninstall.exe"
    ReadRegStr $RidgelineOldRun HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Widget Wall 2"
    StrCpy $RidgelineOldDir "$1"
    DetailPrint "Removing the previous install of Widget Wall 2"
    ClearErrors
    ; Same call the bundler's own reinstall step makes: run in place (_?=) so it can be waited on.
    ExecWait '$0 /S /UPDATE _?=$1' $2
    ${If} ${Errors}
    ${OrIf} $2 <> 0
      StrCpy $2 "failed"
    ${Else}
      ; The old uninstaller deletes its own uninstall entry even in update mode. If it is
      ; still there, the removal did not happen, whatever the exit code said.
      ReadRegStr $2 SHCTX "Software\Microsoft\Windows\CurrentVersion\Uninstall\Widget Wall 2" "UninstallString"
      ${If} $2 != ""
        StrCpy $2 "failed"
      ${Else}
        StrCpy $2 "removed"
      ${EndIf}
    ${EndIf}

    ${If} $2 == "removed"
      ; The in-place uninstaller cannot delete itself; remove it and the folder if empty.
      Delete "$1\uninstall.exe"
      RMDir "$1"
      ; Update mode also skips the old shortcuts and leaves the old install-folder key. Remove
      ; exactly the shortcuts the old installer made for this product name (the Start menu one
      ; and the desktop one) and exactly that one key, never the manufacturer key.
      !insertmacro RidgelineRemoveOldShortcut "$SMPROGRAMS\Widget Wall 2.lnk"
      !insertmacro RidgelineRemoveOldShortcut "$DESKTOP\Widget Wall 2.lnk"
      DeleteRegKey SHCTX "Software\${MANUFACTURER}\Widget Wall 2"
    ${Else}
      DetailPrint "The previous install of Widget Wall 2 could not be removed and was left in place"
      StrCpy $RidgelineOldDir ""
      StrCpy $RidgelineOldRun ""
      MessageBox MB_OK|MB_ICONEXCLAMATION "The earlier install, Widget Wall 2, could not be removed. Ridgeline will be installed beside it. Afterwards, remove Widget Wall 2 in Windows Settings, Installed apps." /SD IDOK
    ${EndIf}
  ${EndIf}

  Pop $3
  Pop $2
  Pop $1
  Pop $0
!macroend

!macro NSIS_HOOK_POSTINSTALL
  Push $0
  Push $1
  Push $2
  Push $3

  ${If} $RidgelineMovedDir != ""
    ; Move the old program aside first: if the new one goes with it, both paths are the same
    ; folder (a junction, a short name), and it goes back. It also goes back when it cannot be
    ; deleted, or when the new program was never written.
    StrCpy $0 "$RidgelineMovedDir\${MAINBINARYNAME}.exe"
    Rename "$0" "$0.old"
    ${If} ${FileExists} "$INSTDIR\${MAINBINARYNAME}.exe"
      Delete "$0.old"
    ${EndIf}
    ${If} ${FileExists} "$0.old"
      Rename "$0.old" "$0"
    ${EndIf}
    ${If} ${FileExists} "$0"
    ${OrIf} ${FileExists} "$0.old"
      DetailPrint "The previous copy of ${PRODUCTNAME} was left in $RidgelineMovedDir"
      StrCpy $RidgelineMovedDir ""
    ${Else}
      ; Tauri puts the licence files, this app's only resources, in _up_.
      RMDir /r "$RidgelineMovedDir\_up_"
      Delete "$RidgelineMovedDir\uninstall.exe"
      RMDir "$RidgelineMovedDir"
    ${EndIf}
  ${EndIf}

  ; The sign-in Run value stays as it is, unless the program it starts is gone: then it follows.
  ; After a proven move, a value that starts with the quoted old path keeps its arguments.
  ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}"
  StrCpy $1 "$\"$RidgelineMovedDir\${MAINBINARYNAME}.exe$\" "
  StrLen $2 $1
  StrCpy $3 $0 $2
  ${If} $RidgelineMovedDir != ""
  ${AndIf} $3 == $1
    StrCpy $3 $0 "" $2
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\" $3"
  ${Else}
    ; Only the path of this program, quoted or not, at a place where it no longer is (the folder
    ; left above, or an MSI install that was removed). Anything else is left alone.
    StrCpy $1 $0
    StrCpy $2 $0 1
    StrCpy $3 $0 1 -1
    ${If} $2 == "$\""
    ${AndIf} $3 == "$\""
      StrCpy $1 $0 -1 1
    ${EndIf}
    ${GetFileName} "$1" $2
    ${If} $2 == "${MAINBINARYNAME}.exe"
    ${AndIfNot} ${FileExists} "$1"
      WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
    ${EndIf}
  ${EndIf}

  ; The installer makes the Start menu shortcut again, but not with /NS or /UPDATE, and the
  ; desktop one only in a silent or passive run. One that still points at the old program follows.
  ${If} $RidgelineMovedDir != ""
    !insertmacro RidgelineMoveShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk"
    !insertmacro RidgelineMoveShortcut "$DESKTOP\${PRODUCTNAME}.lnk"
  ${EndIf}

  Pop $3
  Pop $2
  Pop $1
  Pop $0

  ; A sign-in Run entry that pointed exactly at the old exe moves to the new name and folder.
  ; Anything else in that value (extra arguments, another program) is left alone. This app
  ; creates no Run entry itself.
  ${If} $RidgelineOldDir != ""
  ${AndIf} $RidgelineOldRun != ""
  ${AndIf} $RidgelineOldRun == "$\"$RidgelineOldDir\${MAINBINARYNAME}.exe$\""
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${PRODUCTNAME}" "$\"$INSTDIR\${MAINBINARYNAME}.exe$\""
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Widget Wall 2"
  ${EndIf}
!macroend
