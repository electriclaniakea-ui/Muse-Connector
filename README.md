# Muse Connector

**让云端 Muse 成为你 Windows 电脑上的本地智能体。**

Muse Connector 为 Muse 提供本地执行环境。你在桌面端选好项目，用熟悉的 Muse 对话说出目标。Muse 在云端理解需求、规划步骤，调用你电脑上的工具执行任务，再根据执行结果继续工作。生成的文件直接保存在本机项目里。

[安装 Windows 桌面端](#install) · [让 Muse 引导连接](#handoff) · [了解权限与数据流向](#permissions)

## 用它完成一次工作

假设你有一个文件夹，里面放着各门店的月度销售表。选择这个文件夹作为项目，启用项目 Python 后，就可以在 Muse 里说：

> 把这个项目里各门店的 Excel 合并成一份季度报表，按月画出销售趋势。列名对不上的文件单独列出来，不要改原表。把结果放进 Muse-Output，最后核对合并前后的总金额。

Muse 可以先查看文件清单，再调用本机 Python 处理表格、生成图表，最后回读报表核对金额。你可以在桌面端查看正在运行的任务、检查待审批的代码，或者随时停止任务。

## 桌面端提供哪些能力

| 功能 | 你可以做什么 |
| --- | --- |
| 项目与旁聊 | 为项目命名，添加 1 至 10 个工作目录，关联相关的 Muse 旁聊 |
| 文件与文档 | 搜索文件，读取 PDF、Word、Excel 和 PPT，预览文本修改差异，撤销支持恢复的编辑 |
| 代码与后台任务 | 用隔离 Python 做离线计算，用项目 Python 处理文档和数据，用 PowerShell 运行构建和测试，查看实时输出 |
| Skills 与 MCP | 在全局设置中发现技能、配置服务，再为每个项目选择 Muse 可用的技能和工具 |
| 审批与记录 | 选择只读、全部提问、智能批准或全部允许，查看审批队列、交付记录和工具活动 |

<a id="permissions"></a>
## 哪些工作在本机完成

**Muse 的模型和对话仍在云端。** Windows 桌面端负责执行工具、管理进程、显示审批请求和保存产物。两端通过 Tailscale 私网连接，使用时需要联网并保持桌面端运行。

本机处理数据可以减少上传整份原始文件的需要。Muse 调用读取工具时，返回的文件内容会发往云端，脚本打印的输出和错误信息也可能返回给 Muse。处理敏感资料时，建议先用只读模式和测试目录验证流程，按任务需要开放权限。

内置文件工具按项目目录限制访问范围。项目 Python、PowerShell 和本地 MCP 服务使用当前 Windows 用户权限，可能访问项目外文件和网络。所有旁聊共享桌面端当前选中的项目和权限。

<a id="install"></a>
## Windows x64 安装

从 [GitHub Releases](https://github.com/electriclaniakea-ui/Muse-Connector/releases/latest) 下载 Windows x64 的 EXE，核对发布页的 SHA-256 后运行。当前安装包未签名。安装不会自动启动程序。

1. 在准备好切换时断开旧版。两版共用 4097 端口，安装版单独保存项目和口令。
2. 从开始菜单打开 **Muse Connector Release**。按提示生成口令，存到密码管理器，只在 Muse 官方凭据窗口使用。登录 Tailscale 并确认私网转发。项目 Python 可按需安装。
3. 在 Muse 中绑定安装版凭据，先选择只读测试项目验证。需要重新检查时，退出发行版再打开 **Muse Connector 配置**。

安装版配置位于 `%LOCALAPPDATA%\MuseConnectorRelease` 和 `%APPDATA%\MuseConnectorReleaseDesktop`。卸载会保留这些数据。以下手动命令和口令路径仅适用于源码版。

## 源码版 · Install.cmd

完全退出旧版后双击 `Muse-Desktop.cmd`，在「本机桌面」点击「工作桌面」。源码版在程序缺失或源码更新时使用 .NET Framework 4.8 编译 v7，安装版使用随包程序。默认复用已有登录，精简新建仍属实验功能，无法连接时可使用后台控件。此入口仅供本机操作，不新增 Muse 云端工具。

Muse 已回读确认更新 `local_muse_connector` 的源码版入口和生效条件，保留原审批及文件传输规则。精简新建仍不能保证跳过所有 Windows 自启项。

1. 在 Windows x64 上完整解压 GitHub 项目，关闭旧版桌面端，双击根目录的 **Install.cmd**。建议放在自己有写权限的长期目录。安装期间保持网络连接。
2. 向导检查 Node.js、npm、Electron 和审批组件，准备项目 Python。缺少 Node.js、uv 或 Tailscale 时会询问是否通过 WinGet 安装，输入 y 确认，直接回车跳过。系统可能要求确认安装或登录。若新程序尚未进入 PATH，请重新打开安装向导。
3. 首次安装会弹出一次性口令窗口。将口令保存到密码管理器，再点确认。已有口令不会被替换。已使用向导的用户无需再执行本文的手动口令生成命令。
4. 登录 Tailscale 后，向导会检查转发。没有现存配置时，经你确认才会启用私网 Serve。若尚未登录或存在其他转发，请按第 4 步处理，再次运行向导即可。
5. 安装结束输入 y，启动桌面端并在资源管理器中定位 **docs/MUSE-SETUP.md**。按第 3 步的编号列表选择只读测试项目，核对转发后按第 5 步发送该文件。不要上传整个目录。

桌面端安装完成不代表云端已经连通。若项目 Python 安装失败，仍可先验证只读文件功能。重新运行向导可补装。若设备策略阻止脚本运行，请核对下载来源并使用下方手动安装步骤，受管理设备请联系管理员。

高级选项可在项目根目录的 PowerShell 中运行。只读检查不会安装或修改配置，Python 和私网异常以警告显示。

```powershell
.\setup.ps1 -CheckOnly
.\setup.ps1 -SkipPython -NoLaunch
```

## 1. 准备环境

- Windows x64，普通用户权限。安装 [Node.js](https://nodejs.org/en/download)（安装向导要求 x64 24+，本项目开发环境为 26.x，含 npm）和 [Tailscale](https://tailscale.com/download/windows)，登录自己的私网。
- Muse 端需要支持自定义连接器、凭据保险库和能到达该私网的代理。不同账户的能力可能不同。若不确定，可先将 [MUSE-SETUP.md](docs/MUSE-SETUP.md) 发给 Muse，请它只做第一项能力检查。
- 从 GitHub 下载 ZIP 后完整解压，或克隆仓库。在包含 `Muse-Desktop.cmd` 的文件夹打开 PowerShell。下文命令均从这个目录开始。不要把整个项目或私人文档发给 Muse。

```powershell
node --version
npm.cmd --version
tailscale version
Test-Path .\Muse-Desktop.cmd
```

前三条应显示版本，最后一条应为 True。找不到命令时，先重新打开终端并确认安装路径已加入 PATH。

## 2. 安装本机组件

逐行执行，任何一步失败先解决报错。首次安装需要联网下载依赖和 Electron。

```powershell
npm.cmd --prefix runtime ci --include=dev
npm.cmd --prefix runtime/cherry-policy ci
if (!(Test-Path .\runtime\node_modules\electron\dist\electron.exe)) {
    node .\runtime\node_modules\electron\install.js
}
Test-Path .\runtime\node_modules\electron\dist\electron.exe
New-Item -ItemType Directory -Force .\Muse-Inbox | Out-Null
```

检查结果应为 True。第二套依赖用于 PowerShell 审批引擎，不需要安装 Cherry Studio。首次启动默认选择 Muse-Inbox，先保持它为空。隔离 Python 依赖仓库中的 runtime/wheels。

**可选的项目 Python** 适合 pandas、Office 自动化等任务。先安装 [uv](https://docs.astral.sh/uv/getting-started/installation/)，再运行以下命令。可以等只读验收通过后再装。

```powershell
uv --version
.\runtime\setup-python.ps1
Test-Path .\runtime\.python-local\base\Scripts\python.exe
```

脚本按锁文件准备独立解释器和依赖缓存。首次使用项目 Python 时还会创建项目环境。如果系统策略禁止脚本，请按设备管理要求处理，无需关闭安全策略。

## 3. 创建连接口令并启动

在私人终端执行下面一行。它生成 32 字节随机口令，只向本机配置文件写入 SHA-256 摘要。原始口令在终端显示一次，请立即放入自己的密码管理器，稍后只在 Muse 官方凭据窗口填写。不要截图、贴进聊天或提交到 GitHub。

```powershell
node -e "const f=require('node:fs'),p=require('node:path'),c=require('node:crypto'),d=p.join(process.env.LOCALAPPDATA,'MuseConnector'),t=c.randomBytes(32).toString('hex');f.mkdirSync(d,{recursive:true});f.writeFileSync(p.join(d,'token.sha256'),c.createHash('sha256').update(t).digest('hex'),{flag:'wx'});console.log(t)"
```

出现 EEXIST 表示已有摘要，命令不会覆盖它。已有用户沿用原口令。丢失时先退出 Connector，备份并移走 `%LOCALAPPDATA%\MuseConnector\token.sha256`，重新生成，并更新 Muse 保险库绑定。摘要无法当作口令使用。

1. 双击 **Muse-Desktop.cmd**。首次启动时请确保本机 4097 端口可用。
2. 在桌面端登录 Muse。新建一个专用测试项目，选择空文件夹，审批模式设为**只读**。用记事本创建 UTF-8 文件 `muse-check.txt`，写入一句自己能识别的随机短语。不要提前告诉 Muse 短语。
3. 确认左下角显示工具已连接。如果未启动，点「连接本机工具」。保持窗口打开。
4. 在 PowerShell 验证本机监听。以下请求故意不带凭据。

```powershell
curl.exe -sS -o NUL -w "%{http_code}" http://127.0.0.1:4097/v1/catalog
```

预期 **401**，说明服务在响应且要求认证。000 或拒绝连接时先检查桌面状态、项目路径、口令摘要和端口占用。不要用公开的 ping 结果判断认证成功。

## 4. 配置 Tailscale 私网转发

运行 `tailscale status` 确认本机在线，再执行 `tailscale serve status`。若已有其他 HTTPS 服务占用同一入口，先确认配置归属，避免覆盖。已有正确转发则跳过创建步骤。

```powershell
tailscale serve --bg http://127.0.0.1:4097
tailscale serve status
```

按 Tailscale 的提示启用所需 HTTPS 功能。检查输出中完整的 `https://设备名.网络名.ts.net` 和目标 `http://127.0.0.1:4097`。将私网访问规则限制为需要连接的设备和端口。不要启用 Funnel 或对公网开放 4097。参见 [Tailscale Serve 官方说明](https://tailscale.com/docs/reference/tailscale-cli/serve)。

打开桌面端「设置 → 连接 → 重新检测」，核对设备和转发，使用检测地址并保存。此处保存的是复制指令使用的地址，系统转发仍由 Tailscale 管理。电脑加入私网并不代表 Muse 已经加入，下一步需要单独验证。

<a id="handoff"></a>
## 5. 发一个文件给 Muse

下载 [MUSE-SETUP.md](docs/MUSE-SETUP.md) 的原始 Markdown 文件，作为附件发到 Muse 对话。文件已经内含客户端、连接器描述和使用说明。只需要再发下面这句话。

> 请按附件帮我安装 Muse Connector。先检查你这边的能力，然后每次只让我做一个必要步骤。口令只通过官方凭据窗口填写。最后请读出测试文件中的短语，先不要执行写入和代码任务。

Muse 询问地址时给它第 4 步的 HTTPS 根地址。审批私网设备加入时核实身份。填写凭据时用第 3 步保存的原始口令。若没有可信的凭据输入窗口，请暂停配置。

**验收标准**是 Muse 读出正确短语，同时你在项目详情的工具活动里看到对应请求。只看到连接成功、工具列表或文件名都不算完整验收。

## 6. 日常使用与排障

- 项目可选 1 至 10 个目录，首行为主目录。项目名失焦自动保存。所有旁聊共享当前项目，旁聊关联仅用于导航。换项目后让 Muse 重新读取工具目录。
- 全局设置可扫描 Skills、配置 MCP、检查连接和日志。各项目分别选择允许使用的技能与服务工具。只读模式下部分能力不可用。
- 需要编辑时再改为智能批准。项目 Python、PowerShell 和本地 MCP 具有 Windows 用户权限，可能访问项目外文件和网络。只向可信服务开放所需资料。项目目录列表不能提供系统级隔离。
- 审批在桌面完成。任务等待时不要重复提交。退出桌面端会停止本机服务，后台 Serve 配置仍可能保留。重新启动会按连接偏好自动连接。
- 私网超时先检查两端私网连接、设备授权、443 访问规则和转发。502 检查本机 4097 服务。Muse 端 401 检查设备域名和凭据绑定。403 检查当前项目和授权。排障时只提供脱敏日志。
- 更新版本后在仓库根目录重新执行第 2 步的依赖安装。云端协议变更时重新发送新版安装文档，让 Muse 备份后更新原连接器。无需为普通更新轮换口令。

