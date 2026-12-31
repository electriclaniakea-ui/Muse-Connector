Unicode true
RequestExecutionLevel user
!define MUI_ICON "..\runtime\muse.ico"
!define MUI_UNICON "..\runtime\muse.ico"
!include MUI2.nsh
!include FileFunc.nsh
!include x64.nsh
Name "Muse Connector"
!include release.nsh
!ifdef PATCH
OutFile "Muse-Connector-Update-${PREVIOUS}-to-${VERSION}-x64.exe"
!else
OutFile "Muse-Connector-Setup-${VERSION}-x64.exe"
!endif
InstallDir "$LOCALAPPDATA\Programs\Muse Connector Release"
SetCompressor /SOLID zlib
!define KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\MuseConnectorRelease"
!ifdef PATCH
!define MUI_WELCOMEPAGE_TEXT "从 ${PREVIOUS} 升级到 ${VERSION}。请先关闭 Muse Connector。若原版本不匹配，请使用完整安装包。"
!else
!define MUI_WELCOMEPAGE_TEXT "安装独立发行版，仅供当前用户使用。$\r$\n$\r$\n首次启动请连接 Tailscale，再登录 Muse 并配对。Python 环境可按需联网安装。$\r$\n$\r$\n两个版本共用 4097 端口，启动前请先断开原版。"
!endif
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
Var verify
Var restart
Var mutex
!macro CheckDesktop mode
  IfFileExists "$INSTDIR\bin\resources\app\MCP\${mode}\Muse-${mode}.exe" 0 +5
  ClearErrors
  FileOpen $9 "$INSTDIR\bin\resources\app\MCP\${mode}\Muse-${mode}.exe" a
  IfErrors blocked
  FileClose $9
!macroend
Function .onInit
  System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\MuseConnectorUpdate") p .r2 ?e'
  Pop $3
  StrCpy $mutex $2
  StrCmp $3 183 blocked
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/VERIFY" $1
  IfErrors normal
  StrCpy $verify "yes"
  StrCpy $INSTDIR "$EXEDIR\verify-${VERSION}"
  Goto check
normal:
  ClearErrors
  ${GetOptions} $0 "/RESTART" $1
  IfErrors manual
  StrCpy $restart "yes"
  SetSilent silent
  StrCpy $4 120
waitApp:
  Sleep 500
  ClearErrors
  FileOpen $9 "$INSTDIR\bin\Muse Connector.exe" a
  IfErrors locked
  FileClose $9
  Goto manual
locked:
  IntOp $4 $4 - 1
  IntCmp $4 0 blocked waitApp waitApp
manual:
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
!ifdef PATCH
  IfFileExists "$INSTDIR\bin\resources\app\node.exe" 0 blocked
!endif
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
!ifdef PATCH
 InitPluginsDir
 SetOutPath "$PLUGINSDIR"
 File "update-tree.cjs"
 File "patch-${VERSION}\plan.json"
 SetOutPath "$PLUGINSDIR\changed"
 File /r "patch-${VERSION}\changed\*.*"
 SetOutPath "$INSTDIR"
 ClearErrors
 nsExec::ExecToLog '"$INSTDIR\bin\resources\app\node.exe" "$PLUGINSDIR\update-tree.cjs" "$INSTDIR"'
 Pop $0
 StrCmp $0 "0" prepared
 SetErrorLevel 42
 MessageBox MB_OK "升级校验未通过，请下载完整安装包。原版本未替换。" /SD IDOK
 Abort
prepared:
!else
 SetOutPath "$INSTDIR\incoming"
 SetOverwrite off
 File /r "stage-${VERSION}\*.*"
 SetOutPath "$INSTDIR"
 IfErrors failed
!endif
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
 SetErrorLevel 2
 IfFileExists "$INSTDIR\bin\resources\app\main.cjs" 0 +2
 RMDir /r "$INSTDIR\incoming"
 MessageBox MB_OK "安装未完成，请退出发行版后检查安装目录。原版本位于 bin 或 previous。" /SD IDOK
 Abort
installed:
 SetOverwrite on
 IfFileExists "$INSTDIR\previous\resources\app\main.cjs" 0 +2
 RMDir /r "$INSTDIR\previous"
 WriteUninstaller "$INSTDIR\Uninstall.exe"
 StrCmp $verify "yes" done
 CreateShortcut "$DESKTOP\Muse Connector Release.lnk" "$INSTDIR\bin\Muse Connector.exe" "" "$INSTDIR\bin\resources\app\runtime\muse.ico" 0
 CreateShortcut "$SMPROGRAMS\Muse Connector Release.lnk" "$INSTDIR\bin\Muse Connector.exe" "" "$INSTDIR\bin\resources\app\runtime\muse.ico" 0
 CreateShortcut "$SMPROGRAMS\Muse Connector 配置.lnk" "$INSTDIR\bin\Muse Connector.exe" "--configure" "$INSTDIR\bin\resources\app\runtime\muse.ico" 0
 WriteRegStr HKCU "${KEY}" "DisplayName" "Muse Connector Release"
 WriteRegStr HKCU "${KEY}" "DisplayVersion" "${VERSION}"
 WriteRegStr HKCU "${KEY}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
 StrCmp $restart "yes" 0 done
 Exec '"$INSTDIR\bin\Muse Connector.exe"'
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

