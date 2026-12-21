# Muse Connector 1.1.0 · Windows x64

安装后从开始菜单打开 Muse Connector Release。与源码版共享 4097 端口，请先断开旧版。配置向导会提示口令、Tailscale、转发、Python 和端口状态。只在 Muse 凭据框使用口令。先关闭发行版再从开始菜单重新打开配置。

## 构建候选包

在项目根目录使用已有运行依赖、Node 26 x64 和 Git。构建读取 runtime/node_modules、runtime/cherry-policy/node_modules、runtime/.python-local/uv.exe 及当前 Node 可执行文件。只用可信、干净的依赖目录。安装器工具为 [NSIS 3.0.4.1](https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis-3.0.4.1/nsis-3.0.4.1.7z)，解压到 release-win/tools/nsis。需要空的 stage-110 和 verify-110 路径。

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

## 本地工作桌面

在 1.1.0 Windows 候选版侧栏点击「工作桌面」。需要 .NET Framework 4.8。构建使用 workspace-lab/v7 源码和系统 Framework64 编译器。升级前请保存工作并从托盘退出工作桌面。

- 优先恢复当前用户已登录、已断开的会话。不要接管其他应用正在使用的会话。返回后台控件和收起到托盘可以保留已有连接，断开后可能需要重新验证。
- 没有可复用的会话时，可以使用轻量便笺，或在确认后新建。精简新建只请求 Windows 使用工作台作为初始程序，系统可能忽略，仍可能触发启动项。完整新建会启动常规登录环境。
- 本版只增加本机入口。未新增远程桌面工具，云端 Muse 不能通过这个按钮直接查看、接管桌面或读取登录信息。

## 1.1.0 候选版联调记录

Muse 在原联调会话中确认已保存并回读 local_muse_connector（Muse Connector 本机 Windows 操作）。其 SKILL.md 在“大文件传输”和“审批与续接”之间新增“工作桌面”，保留原有规则。每次更新继续使用同一 Skill，核实本机运行版本、可用工具清单和验证范围。

已验证隔离解包、面板动作、网关目录及合成窗口。尚未在全新系统上验收，也未验证精简新建能否抑制登录启动项。
