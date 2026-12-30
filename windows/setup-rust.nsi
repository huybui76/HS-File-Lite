Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!define /ifndef APP_VERSION "0.7.0"
Name "HS File Lite ${APP_VERSION} · Windows x64"
OutFile "HS-File-Lite-${APP_VERSION}-Windows-x64-Rust-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\HS File Lite Rust"
RequestExecutionLevel user
SetCompressor zlib
BrandingText "HS File Lite ${APP_VERSION}"
Icon "icon.ico"
UninstallIcon "icon.ico"
VIProductVersion "${APP_VERSION}.0"
VIAddVersionKey "ProductName" "HS File Lite"
VIAddVersionKey "FileDescription" "HS File Lite Windows x64 Setup"
VIAddVersionKey "FileVersion" "${APP_VERSION}"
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
!define PS "$WINDIR\Sysnative\WindowsPowerShell\v1.0\powershell.exe"

!macro Fail code message
 DetailPrint "${message}"
 MessageBox MB_ICONSTOP|MB_OK "${message}" /SD IDOK
 SetErrorLevel ${code}
 Abort
!macroend

Function .onInit
 ${IfNot} ${AtLeastWin10}
 ${OrIfNot} ${IsNativeAMD64}
  !insertmacro Fail 10 "Bộ cài này cần Windows 10 hoặc Windows 11 trên máy x64."
 ${EndIf}
FunctionEnd

Function HasWebView2
 SetRegView 32
 ReadRegStr $0 HKLM "${WV_KEY}" "pv"
 SetRegView 64
 StrCmp $0 "" user
 StrCmp $0 "0.0.0.0" user found
 user:
 ReadRegStr $0 HKCU "${WV_KEY}" "pv"
 StrCmp $0 "" absent
 StrCmp $0 "0.0.0.0" absent
 found:
 Push 1
 Return
 absent:
 Push 0
FunctionEnd

Section "HS File Lite"
 SetRegView 64
 nsExec::Exec /TIMEOUT=15000 '"${PS}" -NoProfile -NonInteractive -Command "if (Get-Process -Name $\'HS File Lite$\' -ErrorAction SilentlyContinue) { exit 1 }"'
 Pop $0
 ${If} $0 != 0
  !insertmacro Fail 11 "Đóng HS File Lite trước khi cập nhật, sau đó chạy lại bộ cài."
 ${EndIf}
 InitPluginsDir
 Call HasWebView2
 Pop $0
 ${If} $0 == 0
  DetailPrint "Cài Microsoft Edge WebView2 Runtime từ bộ cài ngoại tuyến."
  SetOutPath "$PLUGINSDIR"
  SetCompress off
  File "WebView2Setup.exe"
  SetCompress auto
  ExecWait '"$PLUGINSDIR\WebView2Setup.exe" /silent /install' $0
  DetailPrint "Mã cài WebView2: $0"
  Call HasWebView2
  Pop $0
  ${If} $0 == 0
   !insertmacro Fail 12 "Không cài được Microsoft Edge WebView2 Runtime. Kiểm tra xem Windows hoặc chính sách của máy có chặn cài đặt WebView2 không."
  ${EndIf}
 ${EndIf}

 ${IfNot} ${FileExists} "$WINDIR\Sysnative\d3d11.dll"
 ${OrIfNot} ${FileExists} "$WINDIR\Sysnative\d3dcompiler_47.dll"
  !insertmacro Fail 15 "Máy thiếu thành phần Direct3D 11 của Windows. Cập nhật hoặc sửa Windows rồi thử lại."
 ${EndIf}

 SetOutPath "$PLUGINSDIR\stage"
 File /oname=HSFileLite.exe "dist\HS File Lite.exe"
 File "dist\libmpv-2.dll"
 File "dist\WebView2Loader.dll"
 File "dist\vulkan-1.dll"
 File "/oname=Đêm nhạc.mp4" "playback-check.mp4"
 File /r "dist\bin"
 File /r "dist\licenses"
 DetailPrint "Kiểm tra FFmpeg và FFprobe."
 nsExec::Exec /TIMEOUT=15000 '"$PLUGINSDIR\stage\bin\ffmpeg.exe" -version'
 Pop $0
 nsExec::Exec /TIMEOUT=15000 '"$PLUGINSDIR\stage\bin\ffprobe.exe" -version'
 Pop $1
 ${If} $0 != 0
 ${OrIf} $1 != 0
  !insertmacro Fail 16 "FFmpeg hoặc FFprobe không chạy được. Kiểm tra bộ cài và chính sách chạy ứng dụng trên máy."
 ${EndIf}
 DetailPrint "Kiểm tra libmpv, Direct3D 11 và giải mã H.264."
 System::Call 'kernel32::SetEnvironmentVariableW(w "HS_LITE_CPU", p 0) i .r0'
 nsExec::Exec /TIMEOUT=25000 '"$PLUGINSDIR\stage\HSFileLite.exe" --hs-lite-check-playback "$PLUGINSDIR\stage\Đêm nhạc.mp4"'
 Pop $0
 StrCpy $3 0
 ${If} $0 != 0
  DetailPrint "Kiểm tra GPU chưa đạt ($0). Thử giải mã bằng CPU."
  System::Call 'kernel32::SetEnvironmentVariableW(w "HS_LITE_CPU", w "1") i .r0'
  nsExec::Exec /TIMEOUT=25000 '"$PLUGINSDIR\stage\HSFileLite.exe" --hs-lite-check-playback "$PLUGINSDIR\stage\Đêm nhạc.mp4"'
  Pop $1
  System::Call 'kernel32::SetEnvironmentVariableW(w "HS_LITE_CPU", p 0) i .r0'
  ${If} $1 != 0
   DetailPrint "Mã kiểm tra phát video bằng CPU: $1"
   !insertmacro Fail 22 "libmpv chưa phát được clip kiểm tra trên máy này. Kiểm tra Windows Update và trình điều khiển GPU rồi thử lại."
  ${EndIf}
  StrCpy $3 1
 ${EndIf}

 SetOutPath "$INSTDIR"
 ClearErrors
 CreateDirectory "$INSTDIR\bin"
 CreateDirectory "$INSTDIR\licenses"
 CopyFiles /SILENT /FILESONLY "$PLUGINSDIR\stage\bin\*.*" "$INSTDIR\bin"
 CopyFiles /SILENT /FILESONLY "$PLUGINSDIR\stage\licenses\*.*" "$INSTDIR\licenses"
 CopyFiles /SILENT "$PLUGINSDIR\stage\libmpv-2.dll" "$INSTDIR"
 CopyFiles /SILENT "$PLUGINSDIR\stage\WebView2Loader.dll" "$INSTDIR"
 CopyFiles /SILENT "$PLUGINSDIR\stage\vulkan-1.dll" "$INSTDIR"
 CopyFiles /SILENT "$PLUGINSDIR\stage\HSFileLite.exe" "$INSTDIR"
 ${IfNot} ${Errors}
  System::Call 'kernel32::MoveFileExW(w "$INSTDIR\HSFileLite.exe", w "$INSTDIR\HS File Lite.exe", i 9) i .r0'
 ${Else}
  StrCpy $0 0
 ${EndIf}
 ${If} $0 == 0
  !insertmacro Fail 17 "Không ghi được bản mới vào thư mục cài đặt. Đóng ứng dụng hoặc kiểm tra quyền ghi rồi thử lại."
 ${EndIf}
 ${If} $3 == 1
  ClearErrors
  FileOpen $1 "$INSTDIR\cpu-only.flag" w
  ${If} ${Errors}
   !insertmacro Fail 17 "Không lưu được chế độ phát bằng CPU trong thư mục cài đặt."
  ${EndIf}
  FileWrite $1 "CPU"
  FileClose $1
 ${Else}
  Delete "$INSTDIR\cpu-only.flag"
 ${EndIf}
 WriteUninstaller "$INSTDIR\Uninstall.exe"
 CreateShortcut "$DESKTOP\HS File Lite Rust.lnk" "$INSTDIR\HS File Lite.exe" "" "$INSTDIR\HS File Lite.exe"
 CreateShortcut "$SMPROGRAMS\HS File Lite Rust.lnk" "$INSTDIR\HS File Lite.exe" "" "$INSTDIR\HS File Lite.exe"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HSFileLiteRust" "DisplayName" "HS File Lite Rust"
 WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\HSFileLiteRust" "DisplayVersion" "${APP_VERSION}"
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
 Delete "$INSTDIR\libmpv-2.dll"
 Delete "$INSTDIR\vulkan-1.dll"
 Delete "$INSTDIR\cpu-only.flag"
 Delete "$INSTDIR\licenses\libcxx.txt"
 Delete "$INSTDIR\licenses\mpv-GPL.txt"
 Delete "$INSTDIR\licenses\mpv-LGPL.txt"
 Delete "$INSTDIR\licenses\mpv.txt"
 Delete "$INSTDIR\licenses\Rust-notices.txt"
 Delete "$INSTDIR\licenses\sources.txt"
 Delete "$INSTDIR\licenses\Vulkan-Loader.txt"
 RMDir "$INSTDIR\licenses"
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
