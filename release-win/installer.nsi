Unicode true
RequestExecutionLevel user
!include MUI2.nsh
!include FileFunc.nsh
!include x64.nsh
Name "Muse Connector"
OutFile "Muse-Connector-Setup-2.0.0-x64.exe"
InstallDir "$LOCALAPPDATA\Programs\Muse Connector Release"
SetCompressor /SOLID zlib
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MuseConnectorRelease"
!define MUI_WELCOMEPAGE_TEXT "安装独立发行版，仅供当前用户使用。$\r$\n$\r$\n首次启动请保存新口令，并在 Muse 中配置凭据。Python 环境可按需联网安装。$\r$\n$\r$\n两个版本共用 4097 端口，启动前请先断开原版。"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
Var verify
!macro CheckDesktop mode
  IfFileExists "$INSTDIR\bin\resources\app\MCP\${mode}\Muse-${mode}.exe" 0 +5
  ClearErrors
  FileOpen $9 "$INSTDIR\bin\resources\app\MCP\${mode}\Muse-${mode}.exe" a
  IfErrors blocked
  FileClose $9
!macroend
Function .onInit
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/VERIFY" $1
  IfErrors normal
  StrCpy $verify "yes"
  StrCpy $INSTDIR "$EXEDIR\verify-200"
  Goto check
normal:
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Muse Connector Release"
check:
  IfFileExists "$INSTDIR\bin\resources\app\workspace\Muse-Workspace.exe" 0 noWorkspace
  ClearErrors
  FileOpen $9 "$INSTDIR\bin\resources\app\workspace\Muse-Workspace.exe" a
  IfErrors blocked
  FileClose $9
noWorkspace:
  !insertmacro CheckDesktop background
  !insertmacro CheckDesktop light
  !insertmacro CheckDesktop rdp
  IfFileExists "$INSTDIR\previous\*.*" blocked
  IfFileExists "$INSTDIR\incoming\*.*" blocked
  IfFileExists "$INSTDIR\bin\*.*" 0 ready
  IfFileExists "$INSTDIR\bin\resources\app\main.cjs" 0 blocked
  IfFileExists "$INSTDIR\Uninstall.exe" 0 blocked
  IfFileExists "$INSTDIR\bin\Muse Connector.exe" 0 blocked
  ClearErrors
  FileOpen $9 "$INSTDIR\bin\Muse Connector.exe" a
  IfErrors blocked
  FileClose $9
  Goto ready
blocked:
  MessageBox MB_OK "发行版或工作桌面正在运行、目录未知或安装未完成，请检查安装目录。未覆盖任何文件。" /SD IDOK
  Abort
ready:
FunctionEnd
Section
 SetOutPath "$INSTDIR\incoming"
 SetOverwrite off
 File /r "stage-200\*.*"
 SetOutPath "$INSTDIR"
 IfErrors failed
 IfFileExists "$INSTDIR\bin\*.*" 0 activate
 ClearErrors
 Rename "$INSTDIR\bin" "$INSTDIR\previous"
 IfErrors failed
activate:
 ClearErrors
 Rename "$INSTDIR\incoming" "$INSTDIR\bin"
 IfErrors restore
 Goto installed
restore:
 Rename "$INSTDIR\previous" "$INSTDIR\bin"
failed:
 MessageBox MB_OK "安装未完成，请退出发行版后检查安装目录。原版本位于 bin 或 previous。" /SD IDOK
 Abort
installed:
 SetOverwrite on
 IfFileExists "$INSTDIR\previous\resources\app\main.cjs" 0 +2
 RMDir /r "$INSTDIR\previous"
 WriteUninstaller "$INSTDIR\Uninstall.exe"
 StrCmp $verify "yes" done
 CreateShortcut "$DESKTOP\Muse Connector Release.lnk" "$INSTDIR\bin\Muse Connector.exe"
 CreateShortcut "$SMPROGRAMS\Muse Connector Release.lnk" "$INSTDIR\bin\Muse Connector.exe"
 CreateShortcut "$SMPROGRAMS\Muse Connector 配置.lnk" "$INSTDIR\bin\Muse Connector.exe" "--configure"
 WriteRegStr HKCU "${KEY}" "DisplayName" "Muse Connector Release"
 WriteRegStr HKCU "${KEY}" "DisplayVersion" "2.0.0"
 WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
done:
SectionEnd
Section "Uninstall"
 StrCmp $INSTDIR "$LOCALAPPDATA\Programs\Muse Connector Release" 0 end
 IfFileExists "$INSTDIR\bin\resources\app\main.cjs" 0 end
 RMDir /r "$INSTDIR\bin"
 IfFileExists "$INSTDIR\bin\*.*" end
 Delete "$DESKTOP\Muse Connector Release.lnk"
 Delete "$SMPROGRAMS\Muse Connector Release.lnk"
 Delete "$SMPROGRAMS\Muse Connector 配置.lnk"
 DeleteRegKey HKCU "${KEY}"
 Delete "$INSTDIR\Uninstall.exe"
 RMDir "$INSTDIR"
end:
SectionEnd

