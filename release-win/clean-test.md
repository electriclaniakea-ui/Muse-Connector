# Muse Connector 1.0.1 纯净 VM 手工测试清单

对象：全新 Windows x64 虚拟机（一次性、可快照回滚），仅测试本目录的安装包。
前提：每个用例开始前打快照；只操作测试 VM，不碰真机。

## 0. 环境基线（先做一次）
- [ ] 快照「干净基线」：无旧版 Muse、无 Node/Electron/uv、无 Tailscale、无 4097 占用。
- [ ] 记录基线：`Get-ChildItem $env:LOCALAPPDATA\Programs`、`$env:APPDATA`、`$env:LOCALAPPDATA` 下无 Muse 相关目录；注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Uninstall\MuseConnectorRelease` 不存在。

## 1. 安装
- [ ] 双击 `Muse-Connector-Setup-1.0.1-x64.exe`，欢迎页出现，提示「两个版本共用 4097，启动前先断开原版」。
- [ ] 全程无 UAC 提权弹窗（应为当前用户级安装）。
- [ ] 安装到 `%LOCALAPPDATA%\Programs\Muse Connector Release`，存在 `bin\Muse Connector.exe`、`Uninstall.exe`、`bin\resources\app\wizard.cjs`。
- [ ] 桌面快捷方式「Muse Connector Release」、开始菜单两个快捷方式（主程序 + 「Muse Connector 配置」）均已创建。
- [ ] 注册表项存在：DisplayName=`Muse Connector Release`、DisplayVersion=`1.0.1`、UninstallString 指向 `Uninstall.exe`。
- [ ] 安装后不自动启动程序、不自动改网关、不安装 Python。
- [ ] 「设置 → 应用」中出现 Muse Connector Release 1.0.1。

## 2. 升级保护
- [ ] 发行版运行时安装应拒绝覆盖。退出后直接覆盖安装，检查 bin 已更新，previous 和 incoming 已清理。

## 3. 离线场景
- [ ] 断网（禁用虚拟网卡）启动程序：能起来、给出口令、提示检查 Tailscale，不出现长时间卡死或崩溃循环。
- [ ] 选择 Python 功能时联网下载失败 → 有明确失败提示，可重试/跳过，程序其余功能不受影响。
- [ ] 恢复网络后重跑「配置」能正常完成。

## 4. 口令（token）
- [ ] 首次启动生成新口令并显示，可复制；关闭后口令不在界面明文常驻。
- [ ] 在 Muse 官方凭据窗口输入该口令，连接成功。
- [ ] 错误口令 → 明确拒绝/连接失败提示，不泄露正确口令。
- [ ] 重启程序后口令仍有效（凭据复用）。
- [ ] 「复制并妥善保存」提示与实际行为一致。

## 5. 端口 4097 冲突
- [ ] 先启动旧版（监听 4097），再启动发行版：给出「端口被占用/请先断开旧版」类明确提示，不静默失败。
- [ ] 反向：先开发行版再起旧版，旧版同样报占用。
- [ ] 用 `Get-NetTCPConnection -LocalPort 4097` 确认同一时刻只有一个进程持有。（只读查询）
- [ ] 断开其中一个后，另一个可正常启动并完成一次请求。

## 6. Tailscale
- [ ] 未安装 Tailscale 启动：提示检查 Tailscale，引导安装需用户确认，不静默安装。
- [ ] 已有可用转发时：可直接复用，不强行改转发配置。
- [ ] 修改转发配置前有明确确认提示。
- [ ] 已装 Tailscale 且转发正常：连接可通，日志无反复重连。

## 7. 升级
- [ ] 先在旧版发行版生成一次数据（改配置、留口令），记录 `%APPDATA%\MuseConnectorReleaseDesktop`、`%LOCALAPPDATA%\MuseConnectorRelease` 内容与文件数。
- [ ] 退出发行版 → 在「应用」中卸载 → 再安装新包：安装顺利，无残留拦截。
- [ ] 升级后数据目录仍在，配置与口令沿用，不需要重新配置。
- [ ] 关闭旧版后直接安装新版，核对版本号和原有数据。

## 8. 回滚
- [ ] 记录从发行版切回原版的步骤：先断开发行版（释放 4097），再启动原版。
- [ ] 回原版后恢复原凭据，Muse 端连接正常。
- [ ] 发行版数据目录未被原版改动；再切回发行版，原配置与口令仍可用。
- [ ] 回滚全程无需卸载发行版即可完成。

## 9. 卸载与数据保留
- [ ] 先放测试文件：安装目录 `bin` 下手动建 `mine.txt`；数据目录下放已知文件。
- [ ] 「应用」中卸载：无 UAC 提权，过程无报错。
- [ ] `%LOCALAPPDATA%\Programs\Muse Connector Release\bin` 已删除，`Uninstall.exe` 与安装根目录已移除。
- [ ] 桌面与开始菜单三个快捷方式全部消失，注册表卸载项已删除。
- [ ] **数据保留**：`%APPDATA%\MuseConnectorReleaseDesktop`、`%LOCALAPPDATA%\MuseConnectorRelease` 完整保留，内容未变。
- [ ] 重装后能直接读到保留的数据，口令与配置可用（无需重新生成）。
- [ ] 边界：把安装目录挪到非默认路径后再卸载 → 按脚本保护逻辑不会误删，需记录实际表现（预期：不执行删除）。

## 10. 收尾
- [ ] 全部用例结束后删除 VM 或回滚到基线快照；不把测试凭据、口令带到真机。
- [ ] 记录失败项：步骤、现象、截图、是否可复现。


