Unicode true
!include "MUI2.nsh"

; Installer for the Windows app build (desktop/windows-app.sh), the counterpart of the macOS Srāva.app.
; NAME is the display name, KEY the ASCII folder, registry and mutex name.
Name "${NAME}"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\${KEY}"
RequestExecutionLevel user
SetCompressor /SOLID lzma
Icon "${APP_ICON}"
UninstallIcon "${APP_ICON}"

; Version details for the file properties, as in Svara.exe. FILE_VERSION has four numbers, such as 1.0.0.0.
VIProductVersion "${FILE_VERSION}"
VIFileVersion "${FILE_VERSION}"
VIAddVersionKey /LANG=1033 "ProductName" "${NAME}"
VIAddVersionKey /LANG=1033 "CompanyName" "TakshLabs"
VIAddVersionKey /LANG=1033 "FileDescription" "${NAME} Setup"
VIAddVersionKey /LANG=1033 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "ProductVersion" "${VERSION}"
VIAddVersionKey /LANG=1033 "LegalCopyright" "© TakshLabs"

; desktop/windows-app.sh sets SIGN when a signing certificate is available.
!ifdef SIGN
  !finalize '${SIGN} "%1"' = 0
  !uninstfinalize '${SIGN} "%1"' = 0
!endif

!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${KEY}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\Svara.exe"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!macro CheckClosed
  System::Call 'kernel32::OpenMutexW(i 0x100000, i 0, w "Local\${KEY}") p .r0'
  StrCmp $0 0 +4
  System::Call 'kernel32::CloseHandle(p r0)'
  MessageBox MB_OK|MB_ICONINFORMATION "Close ${NAME} and run this setup again."
  Abort
!macroend

Function .onInit
  SetRegView 64
  !insertmacro CheckClosed
FunctionEnd

Function un.onInit
  SetRegView 64
  StrCmp $INSTDIR "$LOCALAPPDATA\Programs\${KEY}" +2
  Abort
  !insertmacro CheckClosed
FunctionEnd

Section "${NAME}"
  ; Replace bundled code instead of layering it, so files dropped by a newer build do not linger.
  ; The library lives in $LOCALAPPDATA\Svara, outside $INSTDIR.
  RMDir /r "$INSTDIR\resources"
  SetOutPath "$INSTDIR"
  File /r "${PAYLOAD}\*"
  CreateShortcut "$SMPROGRAMS\${NAME}.lnk" "$INSTDIR\Svara.exe"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "${NAME}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "TakshLabs"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\Svara.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
!if "${KEY}" == "Srava"
  WriteRegStr HKCU "Software\Classes\srava" "" "URL:Srava"
  WriteRegStr HKCU "Software\Classes\srava" "URL Protocol" ""
  WriteRegStr HKCU "Software\Classes\srava\shell\open\command" "" '$\"$INSTDIR\Svara.exe$\" $\"%1$\"'
!endif
SectionEnd

Section "Uninstall"
  Delete "$SMPROGRAMS\${NAME}.lnk"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
!if "${KEY}" == "Srava"
  ReadRegStr $0 HKCU "Software\Classes\srava\shell\open\command" ""
  StrCmp $0 '$\"$INSTDIR\Svara.exe$\" $\"%1$\"' 0 +2
  DeleteRegKey HKCU "Software\Classes\srava"
!endif
  RMDir /r "$INSTDIR"
SectionEnd
