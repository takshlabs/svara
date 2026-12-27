Unicode true
!include "MUI2.nsh"

Name "Srāva Pilot"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\Svara Pilot"
RequestExecutionLevel user
SetCompressor /SOLID lzma
Icon "${APP_ICON}"
UninstallIcon "${APP_ICON}"

!define UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\SvaraPilot"
!define PREVIOUS_UNINSTALL_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\TaalsamhitTrial"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\Svara.exe"
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!macro CheckClosed
  System::Call 'kernel32::OpenMutexW(i 0x100000, i 0, w "Local\TaalsamhitTrial") p .r0'
  StrCmp $0 0 +4
  System::Call 'kernel32::CloseHandle(p r0)'
  MessageBox MB_OK|MB_ICONINFORMATION "Close Srāva and run this setup again."
  Abort
!macroend

Function .onInit
  SetRegView 64
  !insertmacro CheckClosed
  IfFileExists "$LOCALAPPDATA\Programs\Taalsamhit Trial\Taalsamhit.exe" 0 +2
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Taalsamhit Trial"
FunctionEnd

Function un.onInit
  SetRegView 64
  StrCmp $INSTDIR "$LOCALAPPDATA\Programs\Svara Pilot" +3
  StrCmp $INSTDIR "$LOCALAPPDATA\Programs\Taalsamhit Trial" +2
  Abort
  !insertmacro CheckClosed
FunctionEnd

Section "Srāva Pilot"
  ; Replace bundled code instead of layering it, so files dropped by a newer build do not linger.
  ; The library lives in $LOCALAPPDATA\Svara Pilot, outside $INSTDIR.
  RMDir /r "$INSTDIR\resources"
  SetOutPath "$INSTDIR"
  File /r "${PAYLOAD}/*"
  Delete "$SMPROGRAMS\Taalsamhit Trial.lnk"
  Delete "$SMPROGRAMS\Svara Pilot.lnk"
  CreateShortcut "$SMPROGRAMS\Srāva Pilot.lnk" "$INSTDIR\Svara.exe"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  StrCmp $INSTDIR "$LOCALAPPDATA\Programs\Taalsamhit Trial" 0 +3
  Delete "$INSTDIR\Taalsamhit.exe"
  DeleteRegKey HKCU "${PREVIOUS_UNINSTALL_KEY}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayName" "Srāva Pilot"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "Publisher" "TakshLabs"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "DisplayIcon" "$INSTDIR\Svara.exe"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNINSTALL_KEY}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNINSTALL_KEY}" "NoRepair" 1
SectionEnd

Section "Uninstall"
  Delete "$SMPROGRAMS\Srāva Pilot.lnk"
  Delete "$SMPROGRAMS\Svara Pilot.lnk"
  DeleteRegKey HKCU "${UNINSTALL_KEY}"
  RMDir /r "$INSTDIR"
SectionEnd
