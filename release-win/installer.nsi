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
Var blocker
Var managed
!macro Probe file
  StrCpy $blocker "$INSTDIR\bin\${file}"
  IfFileExists "$blocker" 0 +5
  ClearErrors
  FileOpen $9 "$blocker" a
  IfErrors locked
  FileClose $9
!macroend
!macro Archive name
  IfFileExists "$INSTDIR\${name}" 0 +5
  IfFileExists "$INSTDIR\bin\resources\app\main.cjs" 0 blocked
  ClearErrors
  Rename "$INSTDIR\${name}" "$INSTDIR\recovery-$5-${name}"
  IfErrors blocked
!macroend
!macro Failure text
  StrCmp $restart "yes" 0 +4
  SetSilent normal
  MessageBox MB_OK|MB_ICONEXCLAMATION "${text}"
  Quit
  MessageBox MB_OK "${text}" /SD IDOK
  Abort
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
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Muse Connector Release"
  ClearErrors
  ${GetOptions} $0 "/MANAGED" $1
  IfErrors +2
  StrCpy $managed "yes"
  ClearErrors
  ${GetOptions} $0 "/RESTART" $1
  IfErrors managedCheck
  StrCpy $restart "yes"
  SetSilent silent
  Goto waitStart
managedCheck:
  StrCmp $managed "yes" 0 check
waitStart:
  StrCpy $4 120
waitApp:
  Sleep 500
check:
  !insertmacro Probe "Muse Connector.exe"
  !insertmacro Probe "resources\app\node.exe"
  !insertmacro Probe "resources\app\workspace\Muse-Workspace.exe"
  !insertmacro Probe "resources\app\MCP\background\Muse-background.exe"
  !insertmacro Probe "resources\app\MCP\light\Muse-light.exe"
  !insertmacro Probe "resources\app\MCP\rdp\Muse-rdp.exe"
  StrCpy $blocker ""
!ifdef PATCH
  IfFileExists "$INSTDIR\bin\resources\app\node.exe" 0 blocked
!endif
  IfFileExists "$INSTDIR\bin\*.*" 0 archive
  IfFileExists "$INSTDIR\bin\resources\app\main.cjs" 0 blocked
  IfFileExists "$INSTDIR\Uninstall.exe" 0 blocked
  IfFileExists "$INSTDIR\bin\Muse Connector.exe" 0 blocked
archive:
  System::Call 'kernel32::GetTickCount() i .r5'
  !insertmacro Archive previous
  !insertmacro Archive incoming
  Goto ready
locked:
  StrCmp $restart "yes" +2
  StrCmp $managed "yes" 0 blocked
  IntOp $4 $4 - 1
  IntCmp $4 0 blocked waitApp waitApp
blocked:
  SetErrorLevel 23
  !insertmacro Failure "更新未开始。请关闭占用程序或检查安装目录后重试。$\r$\n$blocker"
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
 !insertmacro Failure "升级校验未通过，请下载完整安装包。原版本未替换。"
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
 !insertmacro Failure "安装未完成，请检查安装目录。原版本位于 bin 或 previous。"
installed:
 SetOverwrite on
 StrCmp $managed "yes" +3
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
 ClearErrors
 Exec '"$INSTDIR\bin\Muse Connector.exe" --after-update'
 IfErrors 0 done
 SetErrorLevel 24
 !insertmacro Failure "新版已安装，但启动失败。请从开始菜单打开 Muse Connector。"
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
 DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "MuseConnectorReleaseStartup"
 DeleteRegKey HKCU "${KEY}"
 Delete "$INSTDIR\Uninstall.exe"
 RMDir "$INSTDIR"
end:
SectionEnd

