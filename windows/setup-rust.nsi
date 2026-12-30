Unicode true
!include "MUI2.nsh"
Name "HS File Lite 0.6.7 · Windows x64"
OutFile "HS-File-Lite-0.6.7-Windows-x64-Rust-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\HS File Lite Rust"
RequestExecutionLevel user
SetCompressor /SOLID lzma
BrandingText "HS File Lite 0.6.7"
Icon "icon.ico"
UninstallIcon "icon.ico"
VIProductVersion "0.6.7.0"
VIAddVersionKey "ProductName" "HS File Lite"
VIAddVersionKey "FileDescription" "HS File Lite Windows x64 Setup"
VIAddVersionKey "FileVersion" "0.6.7"
VIAddVersionKey "LegalCopyright" "HS File Lite"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\HS File Lite.exe"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "Vietnamese"
!define WV_KEY "Software\Microsoft\EdgeUpdate\Clients\{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}"
Section "HS File Lite"
 SetRegView 32
 ReadRegStr $0 HKLM "${WV_KEY}" "pv"
 StrCmp $0 "" check_user
 StrCmp $0 "0.0.0.0" check_user install_app
 check_user:
 SetRegView 64
 ReadRegStr $0 HKCU "${WV_KEY}" "pv"
 StrCmp $0 "" install_webview
 StrCmp $0 "0.0.0.0" install_webview install_app
 install_webview:
 InitPluginsDir
 SetOutPath "$PLUGINSDIR"
 File "WebView2Setup.exe"
 ExecWait '"$PLUGINSDIR\WebView2Setup.exe" /silent /install' $0
 StrCmp $0 "0" install_app
 MessageBox MB_ICONSTOP "Không cài được Microsoft Edge WebView2. Kiểm tra kết nối Internet và chạy lại bộ cài."
 Abort
 install_app:
 SetRegView 64
 SetOutPath "$INSTDIR"
 File /r "dist\*.*"
 WriteUninstaller "$INSTDIR\Uninstall.exe"
 CreateShortcut "$DESKTOP\HS File Lite Rust.lnk" "$INSTDIR\HS File Lite.exe" "" "$INSTDIR\HS File Lite.exe"
 CreateShortcut "$SMPROGRAMS\HS File Lite Rust.lnk" "$INSTDIR\HS File Lite.exe" "" "$INSTDIR\HS File Lite.exe"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HSFileLiteRust" "DisplayName" "HS File Lite Rust"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HSFileLiteRust" "DisplayVersion" "0.6.7"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HSFileLiteRust" "DisplayIcon" "$INSTDIR\HS File Lite.exe"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HSFileLiteRust" "UninstallString" '"$INSTDIR\Uninstall.exe"'
SectionEnd
Section "Uninstall"
 SetRegView 64
 DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "HS File Lite Rust"
 Delete "$DESKTOP\HS File Lite Rust.lnk"
 Delete "$SMPROGRAMS\HS File Lite Rust.lnk"
 DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HSFileLiteRust"
 Delete "$INSTDIR\HS File Lite.exe"
 Delete "$INSTDIR\vcruntime140.dll"
 Delete "$INSTDIR\vcruntime140_1.dll"
 Delete "$INSTDIR\msvcp140.dll"
 Delete "$INSTDIR\WebView2Loader.dll"
 Delete "$INSTDIR\bin\ffmpeg.exe"
 Delete "$INSTDIR\bin\ffprobe.exe"
 Delete "$INSTDIR\bin\LICENSE"
 Delete "$INSTDIR\bin\README.txt"
 RMDir "$INSTDIR\bin"
 Delete "$INSTDIR\Uninstall.exe"
 RMDir "$INSTDIR"
SectionEnd
