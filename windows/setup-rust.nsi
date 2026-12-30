Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!define /ifndef APP_VERSION "0.6.10"
Name "HS File Lite ${APP_VERSION} · Windows x64"
OutFile "HS-File-Lite-${APP_VERSION}-Windows-x64-Rust-Setup.exe"
InstallDir "$LOCALAPPDATA\Programs\HS File Lite Rust"
RequestExecutionLevel user
SetCompressor /SOLID lzma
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

Function InstallMediaPack
 DetailPrint "Cài Media Feature Pack từ Windows Update. Windows sẽ yêu cầu quyền quản trị."
 ExecWait '"${PS}" -NoProfile -NonInteractive -WindowStyle Hidden -Command "try { $$p = Start-Process -FilePath (Join-Path $$env:windir $\'System32\dism.exe$\') -ArgumentList $\'/Online /Add-Capability /CapabilityName:Media.MediaFeaturePack~~~~0.0.1.0 /NoRestart$\' -Verb RunAs -WindowStyle Hidden -Wait -PassThru -ErrorAction Stop; exit $$p.ExitCode } catch { exit 13 }"' $0
 ${If} $0 == 3010
 ${OrIf} $0 == 1641
  SetRebootFlag true
  !insertmacro Fail 3010 "Windows cần khởi động lại để hoàn tất Media Feature Pack. Sau khi khởi động lại, chạy lại bộ cài HS File Lite."
 ${ElseIf} $0 != 0
  DetailPrint "Mã cài Media Feature Pack: $0"
  !insertmacro Fail 13 "Không cài được Media Feature Pack. Kiểm tra quyền quản trị và kết nối Windows Update, hoặc cài Media Feature Pack trong Tính năng tùy chọn của Windows."
 ${EndIf}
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
  File "WebView2Setup.exe"
  ExecWait '"$PLUGINSDIR\WebView2Setup.exe" /silent /install' $0
  DetailPrint "Mã cài WebView2: $0"
  Call HasWebView2
  Pop $0
  ${If} $0 == 0
   !insertmacro Fail 12 "Không cài được Microsoft Edge WebView2 Runtime. Kiểm tra xem Windows hoặc chính sách của máy có chặn cài đặt WebView2 không."
  ${EndIf}
 ${EndIf}

 ReadRegStr $2 HKLM "Software\Microsoft\Windows NT\CurrentVersion" "EditionID"
 StrCpy $2 $2 1 -1
 StrCpy $3 0
 ${IfNot} ${FileExists} "$WINDIR\Sysnative\mfplat.dll"
 ${OrIfNot} ${FileExists} "$WINDIR\Sysnative\mf.dll"
 ${OrIfNot} ${FileExists} "$WINDIR\Sysnative\mfreadwrite.dll"
  ${If} $2 != "N"
   !insertmacro Fail 14 "Máy thiếu Media Foundation. Chạy Windows Update hoặc sửa các thành phần Windows rồi thử lại."
  ${EndIf}
  Call InstallMediaPack
  StrCpy $3 1
 ${EndIf}
 ${IfNot} ${FileExists} "$WINDIR\Sysnative\d3d11.dll"
 ${OrIfNot} ${FileExists} "$WINDIR\Sysnative\d3dcompiler_47.dll"
  !insertmacro Fail 15 "Máy thiếu thành phần Direct3D 11 của Windows. Cập nhật hoặc sửa Windows rồi thử lại."
 ${EndIf}

 SetOutPath "$PLUGINSDIR\stage"
 File /oname=HSFileLite.exe "dist\HS File Lite.exe"
 File "playback-check.mp4"
 File /r "dist\bin"
 DetailPrint "Kiểm tra FFmpeg và FFprobe."
 nsExec::Exec /TIMEOUT=15000 '"$PLUGINSDIR\stage\bin\ffmpeg.exe" -version'
 Pop $0
 nsExec::Exec /TIMEOUT=15000 '"$PLUGINSDIR\stage\bin\ffprobe.exe" -version'
 Pop $1
 ${If} $0 != 0
 ${OrIf} $1 != 0
  !insertmacro Fail 16 "FFmpeg hoặc FFprobe không chạy được. Kiểm tra bộ cài và chính sách chạy ứng dụng trên máy."
 ${EndIf}
 DetailPrint "Kiểm tra khởi tạo Direct3D 11 và giải mã clip H.264."
 playback_probe:
 nsExec::Exec /TIMEOUT=25000 '"$PLUGINSDIR\stage\HSFileLite.exe" --hs-lite-check-playback "$PLUGINSDIR\stage\playback-check.mp4"'
 Pop $0
 ${If} $0 == 21
 ${AndIf} $2 == "N"
 ${AndIf} $3 == 0
  Call InstallMediaPack
  StrCpy $3 1
  Goto playback_probe
 ${EndIf}
 ${If} $0 == 20
  !insertmacro Fail 20 "Không khởi tạo được Media Foundation hoặc Direct3D 11. Hãy kiểm tra Windows Update và driver đồ họa của Intel, AMD hoặc NVIDIA."
 ${ElseIf} $0 == 21
  !insertmacro Fail 21 "Máy chưa giải mã được video H.264 qua Media Foundation. Kiểm tra Media Feature Pack, Windows Update và driver đồ họa."
 ${ElseIf} $0 != 0
  DetailPrint "Mã kiểm tra phát video: $0"
  !insertmacro Fail 22 "Bộ kiểm tra phát video không chạy xong. Hãy khởi động lại máy rồi thử lại."
 ${EndIf}

 SetOutPath "$INSTDIR"
 ClearErrors
 CreateDirectory "$INSTDIR\bin"
 CopyFiles /SILENT /FILESONLY "$PLUGINSDIR\stage\bin\*.*" "$INSTDIR\bin"
 CopyFiles /SILENT "$PLUGINSDIR\stage\HSFileLite.exe" "$INSTDIR"
 ${IfNot} ${Errors}
  System::Call 'kernel32::MoveFileExW(w "$INSTDIR\HSFileLite.exe", w "$INSTDIR\HS File Lite.exe", i 9) i .r0'
 ${Else}
  StrCpy $0 0
 ${EndIf}
 ${If} $0 == 0
  !insertmacro Fail 17 "Không ghi được bản mới vào thư mục cài đặt. Đóng ứng dụng hoặc kiểm tra quyền ghi rồi thử lại."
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
