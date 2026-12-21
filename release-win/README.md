# Muse Connector 1.2.0 · Windows x64

安装后从开始菜单打开 Muse Connector Release。与源码版共享 4097 端口，请先断开旧版。配置向导会提示口令、Tailscale、转发、Python 和端口状态。只在 Muse 凭据框使用口令。先关闭发行版再从开始菜单重新打开配置。

## 构建候选包

在项目根目录使用已有运行依赖、Node 26 x64 和 Git。构建读取 runtime/node_modules、runtime/cherry-policy/node_modules、runtime/.python-local/uv.exe 及当前 Node 可执行文件。只用可信、干净的依赖目录。安装器工具为 [NSIS 3.0.4.1](https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis-3.0.4.1/nsis-3.0.4.1.7z)，解压到 release-win/tools/nsis。需要空的 stage-120 和 verify-120 路径。

```powershell
node release-win/build.cjs
& .\release-win\tools\nsis\makensis.exe /INPUTCHARSET UTF8 /V2 release-win\installer.nsi
powershell.exe -NoProfile -ExecutionPolicy Bypass -File release-win/verify.ps1
```

验证模式跳过注册表、快捷方式和生产目录，测试端口为 19510。向导测试使用合成状态，独立执行 wizard-test.cjs。实际安装验收见 [干净系统清单](clean-test.md)。

## 更新与恢复

退出发行版，运行新安装器。文件先解包到 incoming，再将 bin 改名为 previous，然后启用新包。切换失败时尝试恢复旧目录。若安装中断，请先核对 %LOCALAPPDATA%\Programs\Muse Connector Release 下的 bin、previous 和 incoming，保留所有副本再处理。新版本启动后的故障不会自动回滚。卸载会移除 bin，勿存入个人文件。

发布前在干净 Windows 中完成实际安装、升级和卸载验收，核对依赖许可、包签名与摘要。仅发布 EXE，勿上传工作目录、测试配置或用户数据。

仅在一次性干净虚拟机内，把 EXE 和 clean-smoke.ps1 放在同一目录，设置 $env:MUSE_DISPOSABLE_VM='YES' 后运行脚本，可离线检查实际安装、注册表、重复安装、卸载和数据保留。脚本会真实安装和卸载，不要在日常使用的电脑运行。图形交互和真实网络绑定仍按清单手测。

## 桌面与 Skill 来源

1.2.0 在设置 → MCP 注册后台控件、轻量便签和 RDP。项目默认不授权。需要 .NET Framework 4.8。升级前先保存工作并退出桌面服务。RDP 共享程序位于 bin/resources/app/MCP/rdp/Muse-rdp.exe。仅需主桌面操作时，可另行运行 bin/Install-Windows-MCP.cmd 联网安装 Windows-MCP 0.8.5。

在设置 → Skills 添加目录，再到项目选择技能。移除来源保留文件。详见主 README。
