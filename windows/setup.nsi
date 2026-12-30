Unicode true
!include "MUI2.nsh"
Name "HS File Lite 0.6.5 · Windows x64"
OutFile "HS-File-Lite-0.6.5-Windows-x64-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\HS File Lite"
RequestExecutionLevel user
SetCompressor zlib
BrandingText "HS File Lite 0.6.5"
Icon "dist\resources\app\icon.ico"
UninstallIcon "dist\resources\app\icon.ico"
VIProductVersion "0.6.5.0"
VIAddVersionKey "ProductName" "HS File Lite"
VIAddVersionKey "FileDescription" "HS File Lite Windows x64 Setup"
VIAddVersionKey "FileVersion" "0.6.5"
VIAddVersionKey "LegalCopyright" "HS File Lite"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\HS File Lite.exe"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Vietnamese"
Section "HS File Lite"
 SetOutPath "$INSTDIR"
 File /r "dist\*.*"
 WriteUninstaller "$INSTDIR\Uninstall.exe"
 CreateShortcut "$DESKTOP\HS File Lite.lnk" "$INSTDIR\HS File Lite.exe" "" "$INSTDIR\resources\app\icon.ico"
 CreateShortcut "$SMPROGRAMS\HS File Lite.lnk" "$INSTDIR\HS File Lite.exe" "" "$INSTDIR\resources\app\icon.ico"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HSFileLite" "DisplayName" "HS File Lite"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HSFileLite" "DisplayVersion" "0.6.5"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HSFileLite" "DisplayIcon" "$INSTDIR\resources\app\icon.ico"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HSFileLite" "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd
Section "Uninstall"
 Delete "$DESKTOP\HS File Lite.lnk"
 Delete "$SMPROGRAMS\HS File Lite.lnk"
 DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HSFileLite"
 !include "remove.nsh"
 Delete "$INSTDIR\Uninstall.exe"
 RMDir "$INSTDIR"
SectionEnd
