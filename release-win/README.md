# Muse Connector 2.2.0 · Windows x64

安装后从开始菜单打开 Muse Connector Release。与源码版共享 4097 端口，请先断开旧版。配置向导会提示口令、Tailscale、转发、Python 和端口状态。只在 Muse 凭据框使用口令。先关闭发行版再从开始菜单重新打开配置。

## 构建候选包

在项目根目录使用已有运行依赖、Node 26 x64 和 Git。构建读取 runtime/node_modules、runtime/cherry-policy/node_modules、runtime/.python-local/uv.exe 及当前 Node 可执行文件。只用可信、干净的依赖目录。安装器工具为 [NSIS 3.0.4.1](https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis-3.0.4.1/nsis-3.0.4.1.7z)，解压到 release-win/tools/nsis。需要空的 stage-2.2.0 和 verify-2.2.0 路径。

```powershell
node release-win/build.cjs
& .\release-win\tools\nsis\makensis.exe /INPUTCHARSET UTF8 /V2 release-win\installer.nsi
powershell.exe -NoProfile -ExecutionPolicy Bypass -File release-win/verify.ps1
```

验证模式跳过注册表、快捷方式和生产目录，测试端口为 19510。向导测试使用合成状态，独立执行 wizard-test.cjs。实际安装验收见 [干净系统清单](clean-test.md)。

## 增量发布

在 release.json 中填写 version 和 previous，并准备对应的 v版本号.md。主分支提交 release.json 后触发 Windows 发布工作流。工作流先验证全量安装，再从 GitHub 下载上一版安装器，按 GitHub 资产摘要校验，隔离安装后从实际文件生成增量。独立升级后的整个文件树必须和新构建一致才能发布。手动运行工作流前应确认版本号尚未发布。缺少可信的旧安装包时工作流停止，不会盲目执行。

2.1.0 首次升级需要手动运行对应 Update 包。2.2.0 起安装版启动后检查公开仓库的 latest.json，在设置的「关于」页提示可用更新，由用户确认下载和重启。程序仅选择与当前版本和文件树匹配、体积小于全量包的增量。没有匹配时选完整包，增量下载或摘要校验失败时可确认改用完整包。仅在 Windows x64 安装版启用。更新会关闭本机进程，请等待任务结束。开发版不会自动更新。

在干净的构建目录执行 node release-win/update-test.cjs 可测试差分、损坏处理、版本选择和下载校验。构建全量包后，设置 GITHUB_REPOSITORY 并登录 gh，运行 release-win/verify-release.ps1 可复现 CI 的隔离安装与差分验证。该流程和 verify.ps1 应在不同的干净目录中分别运行。

## 更新与恢复

退出发行版，运行新安装器。文件先解包到 incoming，再将 bin 改名为 previous，然后启用新包。切换失败时尝试恢复旧目录。若安装中断，请先核对 %LOCALAPPDATA%\Programs\Muse Connector Release 下的 bin、previous 和 incoming，保留所有副本再处理。新版本启动后的故障不会自动回滚。卸载会移除 bin，勿存入个人文件。

发布前在干净 Windows 中完成实际安装、升级和卸载验收，核对依赖许可、包签名与摘要。仅发布安装包、升级包、校验文件和 latest.json，勿上传工作目录、测试配置或用户数据。

仅在一次性干净虚拟机内，把 EXE、release.json 和 clean-smoke.ps1 放在同一目录，设置 $env:MUSE_DISPOSABLE_VM='YES' 后运行脚本，可离线检查实际安装、注册表、重复安装、卸载和数据保留。脚本会真实安装和卸载，不要在日常使用的电脑运行。图形交互和真实网络绑定仍按清单手测。

## 桌面与 Skill 来源

2.1.0 在设置 → MCP 注册后台控件、轻量便签和 RDP。项目默认不授权。需要 .NET Framework 4.8。升级前先保存工作并退出桌面服务。RDP 共享程序位于 bin/resources/app/MCP/rdp/Muse-rdp.exe。仅需主桌面操作时，可另行运行 bin/Install-Windows-MCP.cmd 联网安装 Windows-MCP 0.8.5。

在设置 → Skills 添加目录，再到项目选择技能。移除来源保留文件。详见主 README。
