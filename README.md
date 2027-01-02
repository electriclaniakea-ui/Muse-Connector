# Muse Connector

<a id="english"></a>

**English** · [简体中文](#chinese)

**Give Muse access to tools on your Windows PC.** Choose a project on your desktop and describe the task in a Muse conversation. Muse plans the work in the cloud, calls local tools, and checks the results. Generated files stay in your project folder.

[Download for Windows x64](https://github.com/electriclaniakea-ui/Muse-Connector/releases/latest) · [Installation](#install-en) · [Connect Muse](#handoff-en) · [Permissions and privacy](#permissions-en)

[Multi-device setup / 多设备同步说明](docs/multi-device.md)

## What changed in 2.3.0

- [Release notes](release-win/v2.3.0.md) · General settings, optional system tray, update recovery and background task status.

- Pair a PC in Settings → Connection → Re-pair. The desktop app includes Muse-Connector-Cloud-2.3.0.zip. Send it to Muse and ask it to follow INSTALL.md before pairing.
- **Use a trusted tailnet.** Connector automatically shares project names, folder paths, side chat titles and identifiers with reachable Connector peers in the same tailnet, including other accounts and tagged devices. Local files and execution permissions stay on each PC.
- Drag the divider between projects and side chats. Double-click to reset its height.

## Changes in 2.0

- Click a project to switch without opening settings. Right-click for details or removal. Choose Light, Dark or System in Settings.
- Register a side chat and link its projects. The Connector ID selects the available tools. It is not proof of identity.
- In Settings → MCP, add a folder, review detected servers and test the selected entry before granting access per project. Expand a server to manage individual tools.
- Ask Muse to call `notify_complete` when finished. Windows notifications show task previews. Click the body for details, approve once, reject, or use a scoped grant when offered. Previews may expose commands or filenames on shared screens.

## Try it with a sales report

Select a folder of monthly sales spreadsheets, enable project Python, and ask Muse to do the following.

> Combine the stores’ Excel files into a quarterly report. Plot monthly sales, list any files with mismatched columns, and leave the originals untouched. Save the report in Muse-Output and check that the totals match the source files.

Muse can list the files, process them with local Python, and reopen the report to verify the totals. You can review code before approving it, follow live output, or stop a running task.

## Features

| Feature | What you can do |
| --- | --- |
| Projects and side chats | Group 1–10 folders into a project and link related Muse conversations. |
| Files and documents | Search files, read PDF and Office documents, preview text changes, and undo supported edits. |
| Code and background tasks | Run offline calculations in isolated Python, process data with project Python, and run builds or tests with PowerShell. |
| Skills and MCP | Manage sources and services globally, then choose which skills and tools each project exposes. |
| Approvals and history | Choose an approval mode and review pending requests, completed work, and tool activity. |

<a id="permissions-en"></a>
## Permissions and privacy

**Muse runs in the cloud.** The Windows app runs tools, manages processes, displays approvals, and saves files. Keep the app open and both sides connected through your private Tailscale network.

Local processing can reduce the need to upload entire files. Content returned by read tools goes to Muse. Script output, errors, and requested screenshots may also reach the cloud. Start with an empty test folder in read-only mode.

Built-in file tools respect project folder boundaries. Project Python, PowerShell, and local MCP servers run with your Windows user permissions and may access other folders and the network. Muse Connector assigns a reusable Connector ID when you register a side chat. Muse receives registered chat titles and IDs when it refreshes the tool catalog. One chat can be linked to several projects. Linked projects are available automatically. IDs select a scope and can be shared across chats. Switching views keeps tasks running.

<a id="install-en"></a>
## Install on Windows x64

Download the EXE from [GitHub Releases](https://github.com/electriclaniakea-ui/Muse-Connector/releases/latest). The installer is unsigned. Compare its SHA-256 checksum with the release notes before running it. Installation does not start the app automatically.

1. Disconnect the old instance when ready to switch. The installed and source editions share port `4097` but keep separate projects and credentials.
2. Open **Muse Connector Release**, sign in to Tailscale, configure private forwarding and sign in to Muse. Project Python is optional.
3. Send the bundled Cloud ZIP to Muse for installation or upgrade. Prepare the pairing message, send it, then enter the raw token only in the official vault and approve the device address. Wait for the verification receipt.

Uninstalling preserves data in `%LOCALAPPDATA%\MuseConnectorRelease` and `%APPDATA%\MuseConnectorReleaseDesktop`. The manual token commands below apply only to the source edition.

## Desktop MCP services

Version 2.1.0 includes three desktop services. Manage them in **Settings → MCP** and enable individual tools in **Project → MCP**. Projects grant no desktop access by default. The [source edition](MCP/) builds native helpers on demand with .NET Framework 4.8.

| Tool prefix | Actions | Scope |
| --- | --- | --- |
| `mcp_background__` | start, scan, click, set, stop | Pick a window locally. Scan for buttons and non-password fields. IDs expire after 60 seconds. Scan again after each action. |
| `mcp_light__` | start, read, set, stop | A separate scratchpad in the current session. One line, up to 500 characters. |
| `mcp_rdp__` | start, status, screenshot, click, type, stop | A local Windows child session. Never switch automatically to the main desktop. |

**Read only** disables MCP tools. **Always ask** prompts for each call. **Allow all** runs enabled tools directly. **Smart approval** lets you approve once or authorize the same tool for 30 minutes across all chats and argument values on the current connection. Disconnecting clears temporary grants.

In a new `compact` session the initial program opens the sharing dialog automatically. Select **开启共享** locally. Save before closing the viewer or calling `stop`. Both request a normal sign-out from the verified child workbench. Check `status` for `logged_off`. If Windows blocks sign-out, handle any save prompts. Reused sessions only disconnect. Windows logon tasks can still run.

Prefer `mode=reuse` to resume a disconnected session. Experimental `mode=compact` creates a session with your confirmation and may trigger Windows startup apps. Sign in locally. In the child session, select **管理 Muse 屏幕共享** on the workbench or run `bin/resources/app/MCP/rdp/Muse-rdp.exe` from the installation directory (`MCP/rdp/Muse-rdp.exe` in a source checkout). Select **开启共享**. Wait for `status` to return `ready`. Close sensitive windows before requesting a screenshot of the child session’s entire primary display.

Use the schemas from `GET /v1/catalog` to call `POST /v1/call`. For pending requests, poll `task_status` with the original ID. Parse the completed `output` as JSON, then parse `text[0]` for action data. Decode `image.base64` as JPEG. A click uses original image coordinates. Typing replaces the entire focused non-password field. Both require the latest single-use `frame`, valid for 90 seconds. Verify the result before continuing and do not retry failures automatically. End-to-end RDP control and image decoding in Muse still need verification.

The optional `windows_mcp` service operates on your **main desktop**. To install it, exit the installed edition and run `bin/Install-Windows-MCP.cmd` with an internet connection. Keep it disabled unless you need main desktop control. Never use it as an automatic RDP fallback.

## Custom Skill sources

In **Settings → Skills → Add folder**, select one or more skill folders or collections. Connector uses the original files in place. Each `SKILL.md` needs YAML front matter with `name` and `description`. Enable skills in **Project → Skills** to expose them to Muse. Adding a source grants no general folder access. Scripts follow project approval rules.

- Add up to 32 custom sources. Discovery searches five levels deep, stops at each `SKILL.md`, and skips hidden directories, dependencies, and directory links.
- Limits are 256 KiB per skill file and up to 4,000 directories, 500 skills, and approximately 8 MiB of instructions per source.
- Skills with the same name in different locations remain distinct. Disabling a source preserves selections. Removing it clears its grants and leaves the files intact.
- Changes refresh automatically. Rescan manually if monitoring is unavailable. Use the current catalog’s `name` and `url` for each skill.

## Install from source with Install.cmd

1. Extract the full repository into a writable folder on Windows x64. Close the old client, stay online, and double-click **Install.cmd**.
2. Setup checks Node.js, npm, Electron, and approval components, then prepares project Python. If prompted to install Node.js, uv, or Tailscale through WinGet, type `y` to accept or press Enter to skip. Restart setup if PATH has not refreshed.
3. Save the one-time token in a password manager before confirming. Setup preserves existing tokens. Skip manual token generation if the wizard has already created one.
4. Sign in to Tailscale. Setup asks before enabling private Serve forwarding when no route exists. For existing routes, follow step 4 below.
5. Type `y` to launch the app and locate [MUSE-SETUP.md](docs/MUSE-SETUP.md). Create the read-only project described in step 3, verify forwarding, and send only the setup document to Muse.

If Python setup fails, you can still test file reads and rerun setup later. Follow your device’s script policies. From PowerShell in the repository root, the first command checks prerequisites without changing your setup. The second skips Python and leaves the app closed.

```powershell
.\setup.ps1 -CheckOnly
.\setup.ps1 -SkipPython -NoLaunch
```

## Manual source setup

### 1. Check prerequisites

Use Windows x64 with a standard user account, [Node.js](https://nodejs.org/en/download) x64 24 or newer with npm (developed on 26.x), and [Tailscale](https://tailscale.com/download/windows). Sign in to your private network. Muse needs custom connectors, a credential vault, and a proxy that can reach your network. If unsure, send [MUSE-SETUP.md](docs/MUSE-SETUP.md) to Muse and ask for the capability check only.

Clone or extract the repository and open PowerShell in the directory containing `Muse-Desktop.cmd`. Run all commands there.

```powershell
node --version
npm.cmd --version
tailscale version
Test-Path .\Muse-Desktop.cmd
```

Expect three version numbers followed by `True`. If a command is missing, reopen PowerShell and check PATH.

### 2. Install dependencies

Run each command in order and resolve errors before continuing. The first install downloads dependencies and Electron.

```powershell
npm.cmd --prefix runtime ci --include=dev
npm.cmd --prefix runtime/cherry-policy ci
if (!(Test-Path .\runtime\node_modules\electron\dist\electron.exe)) {
    node .\runtime\node_modules\electron\install.js
}
Test-Path .\runtime\node_modules\electron\dist\electron.exe
New-Item -ItemType Directory -Force .\Muse-Inbox | Out-Null
```

The file check should return `True`. The second dependency set powers PowerShell approvals. Cherry Studio is optional. Keep the initial `Muse-Inbox` folder empty. Isolated Python uses `runtime/wheels`.

For pandas or Office automation, install [uv](https://docs.astral.sh/uv/getting-started/installation/) and optionally set up project Python.

```powershell
uv --version
.\runtime\setup-python.ps1
Test-Path .\runtime\.python-local\base\Scripts\python.exe
```

Setup uses a lockfile to prepare an interpreter and cache dependencies. The first use creates a project environment.

### 3. Create a token and start the app

Run this once in a private terminal. It generates 32 random bytes, saves only a SHA-256 digest, and displays the original token once. Save it immediately. Never share the token in chat, screenshots, or Git.

```powershell
node -e "const f=require('node:fs'),p=require('node:path'),c=require('node:crypto'),d=p.join(process.env.LOCALAPPDATA,'MuseConnector'),t=c.randomBytes(32).toString('hex');f.mkdirSync(d,{recursive:true});f.writeFileSync(p.join(d,'token.sha256'),c.createHash('sha256').update(t).digest('hex'),{flag:'wx'});console.log(t)"
```

`EEXIST` means a digest already exists. Reuse the original token. If lost, exit Connector, back up and move `%LOCALAPPDATA%\MuseConnector\token.sha256`, regenerate the token, and update the Muse vault. The digest cannot authenticate a connection.

1. Make sure port 4097 is free and launch **Muse-Desktop.cmd**.
2. Sign in to Muse. Create a read-only project in an empty folder. Create a UTF-8 file named `muse-check.txt` with a unique phrase. Keep the phrase private until the test finishes.
3. Check the connection status in the lower left. If needed, select **连接本机工具**. Leave the app open.
4. Test the local listener without credentials.

```powershell
curl.exe -sS -o NUL -w "%{http_code}" http://127.0.0.1:4097/v1/catalog
```

Expect **401**. A connection failure or `000` calls for checking the app, project path, token digest, and port.

### 4. Configure private forwarding

Run `tailscale status` and `tailscale serve status`. Check who owns any existing HTTPS route before making changes. Skip the first command below if the correct route already exists.

```powershell
tailscale serve --bg http://127.0.0.1:4097
tailscale serve status
```

Confirm that the displayed HTTPS address forwards to `http://127.0.0.1:4097`. Restrict private network access to the required devices and ports. Do not enable Funnel or expose 4097 publicly. See [Tailscale Serve](https://tailscale.com/docs/reference/tailscale-cli/serve).

In **Settings → Connection**, run detection again, check the device and route, and save the detected address. This updates the address in copied instructions. Tailscale manages the actual forwarding.

<a id="handoff-en"></a>
## 5. Connect Muse and verify access

Create the read-only test file described in step 3 if you used the installer. Download [MUSE-SETUP.md](docs/MUSE-SETUP.md) as raw Markdown and attach it to a Muse conversation with this message.

> Help me set up Muse Connector using the attachment. Check your capabilities first, then guide me through one necessary step at a time. I’ll enter the token only in the official credential dialog. Finally, read the phrase from the test file. Do not write files or run code yet.

Provide the HTTPS root address from step 4. Verify the device identity before approving a network join. Enter the original token only in a trusted credential dialog. Pause if one is unavailable.

**The test passes when Muse reads the correct phrase and the matching request appears in the project’s tool activity.** A connection indicator or file listing alone is insufficient.

## 6. Everyday use and troubleshooting

- The first folder is the primary directory. Project names save when the field loses focus. Chat links determine project scope. Refresh the catalog after enabling or disabling projects. In multi-project mode, use the same project prefix for tools and task status.
- Start in read-only mode and enable editing when needed. Grant only the tools and files you trust each service to access.
- Approve pending work locally and avoid duplicate submissions. Exiting stops the local service. Tailscale Serve may remain configured. Restarting follows your connection preferences.
- For timeouts, check both devices, network authorization, port 443, and forwarding. For `502`, check the listener on 4097. For `401`, check the hostname and credential binding. For `403`, check project permissions. Share only redacted logs.
- After a source update, repeat dependency installation in step 2. If the cloud protocol changes, send the new setup guide and ask Muse to back up and update the existing connector. Routine updates do not require token rotation.

[简体中文 ↓](#chinese) · [Back to top ↑](#english)

---

<a id="chinese"></a>

## Muse Connector 中文说明

[English](#english) · **简体中文**

**让云端 Muse 成为你 Windows 电脑上的本地智能体。**

Muse Connector 为 Muse 提供本地执行环境。你在桌面端选好项目，用熟悉的 Muse 对话说出目标。Muse 在云端理解需求、规划步骤，调用你电脑上的工具执行任务，再根据执行结果继续工作。生成的文件直接保存在本机项目里。

[安装 Windows 桌面端](#install) · [让 Muse 引导连接](#handoff) · [了解权限与数据流向](#permissions)

## 2.3.0 新功能

- [更新说明](release-win/v2.3.0.md) · 常规设置、系统托盘、更新恢复和后台任务状态。

- 设置顺序为项目、设备与同步、连接、Skills、MCP、外观、日志、协作说明。侧栏的项目与旁聊分隔线支持拖动，双击恢复默认高度。
- [多设备同步](docs/multi-device.md)默认开启。同一 Tailscale 网络内互通的 Connector 会自动共享项目名、目录路径、旁聊标题和标识，包括其他账号和标签设备。请仅在可信网络使用。文件和执行权限保留在本机。

## 2.0 新功能

- 左键切换项目，右键查看详情或删除项目。全局设置中的外观可选浅色、深色或跟随系统。
- 登记旁聊后可关联多个项目。连接编号用于选择工具范围，不能作为身份凭据。
- 在「设置 → MCP」添加目录，核对扫描结果并测试所选入口，再按项目授权。展开服务可管理单个工具。
- 需要完工提醒时，请让 Muse 完成任务后调用 `notify_complete`。审批通知显示任务摘要，可批准一次、拒绝或使用当前可用的持续授权。点击正文查看详情。共享屏幕时请注意命令和文件名等信息。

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

内置文件工具按项目目录限制访问范围。项目 Python、PowerShell 和本地 MCP 服务使用当前 Windows 用户权限，可能访问项目外文件和网络。登记旁聊时自动分配关联编号，Muse 刷新工具目录即可获取已登记的标题和编号。可在多个项目复用同一旁聊，也可跨旁聊共享编号。关联项目自动可用，切换页面不会停止任务。

<a id="install"></a>
## Windows x64 安装

从 [GitHub Releases](https://github.com/electriclaniakea-ui/Muse-Connector/releases/latest) 下载 Windows x64 的 EXE，核对发布页的 SHA-256 后运行。当前安装包未签名。安装不会自动启动程序。

1. 在准备好切换时断开旧版。两版共用 4097 端口，安装版单独保存项目和口令。
2. 打开 **Muse Connector Release**，登录 Tailscale，配置私网转发，进入主窗口登录 Muse。Python 按需安装。
3. 将内置的 Muse-Connector-Cloud-2.3.0.zip 发给 Muse，要求按 INSTALL.md 安装或升级。点击「准备配对信息」，核对并发送。在官方保险库填写原始口令，批准地址后等待验证回执。以后在「设置 → 连接 → 重新配对」操作。

安装版配置位于 `%LOCALAPPDATA%\MuseConnectorRelease` 和 `%APPDATA%\MuseConnectorReleaseDesktop`。卸载会保留这些数据。以下手动命令和口令路径仅适用于源码版。

安装版 2.1.0 已内置三个桌面 MCP。安装目录下的 `bin/resources/app/MCP/rdp/Muse-rdp.exe` 用于在子会话中开启共享。可选主桌面服务需退出发行版后运行 `bin/Install-Windows-MCP.cmd` 联网安装。项目默认不授权。

## 桌面 MCP 服务

双击 `Muse-Desktop.cmd`，在「设置 → MCP」管理服务，在「项目 → MCP」勾选要给 Muse 的工具。源码版首次从 [MCP](MCP/) 注册三个 stdio 服务，默认无授权。桌面程序按需用 .NET Framework 4.8 编译。只读模式停用，全部提问逐次确认，全部允许直接调用已勾选项，智能批准可选择本连接同一工具授权 30 分钟（所有对话、不同参数）。断开连接会清除限时授权。安装版 2.1.0 同样支持这些功能。

| 工具前缀 | 操作 | 操作范围 |
| --- | --- | --- |
| mcp_background__ | start、scan、click、set、stop | 本机手选一个窗口。扫描返回按钮和非密码输入框，控件 ID 最长 60 秒，每次操作后重新扫描。 |
| mcp_light__ | start、read、set、stop | 同一登录下的独立便签，单行最多 500 字，不提供通用应用桌面。 |
| mcp_rdp__ | start、status、screenshot、click、type、stop | 仅本机 Windows 子会话，禁止自动切换至主屏。 |

新建 compact 子桌面时，精简工作台会自动打开共享窗口，请本人点击「开启共享」。关闭查看器或调用 stop 前先保存工作。验证工作台后会请求正常注销，status 返回 logged_off 才表示会话已退出。logging_off 表示等待中，logoff_unconfirmed 时请处理保存提示或在子桌面内手动注销。reuse 只断开。独立登录任务仍可能运行。

发行版 RDP 优先使用 mode=reuse 仅恢复已断开的登录。仅经用户确认才用 mode=compact 实验新建，Windows 仍可能启动自启程序。用户在本机完成登录，在子会话工作台点击「管理 Muse 屏幕共享」或在子会话中双击 MCP/rdp/Muse-rdp.exe，点击「开启共享」。status 返回 ready 后才请求截图。截图包含子会话整个主屏，先关闭敏感窗口。

按 /v1/catalog 的参数调用 /v1/call，审批后用 task_status 查询 id。将完成结果的 output 解析为 JSON，再解析 text[0] 取得操作数据。截图用 image.base64 解码 JPEG，click 使用原图像素坐标，type 替换焦点非密码编辑框全文。两者都要传最近截图的 frame，单次有效 90 秒。操作后重新查看结果，失败不得自动重试。真实子会话的共享和 Muse 解图仍待联调。

另有可选 windows_mcp，作用于当前主桌面，默认不授权。不得用作 RDP 的自动兜底。

## 自定义 Skill 来源

全局设置 → Skills → 添加文件夹。可以多选单个技能或集合，直接引用原目录。每份 SKILL.md 须有 YAML 头，包含 name 和 description。项目 → Skills 勾选后才会出现在该项目的 Muse 目录中。添加来源不会授予普通文件访问权限，脚本沿用项目审批规则。

最多添加 32 个自定义来源。每个来源向下查找五层，遇到 SKILL.md 即停止下钻，跳过隐藏目录、依赖目录和目录链接。单文件上限 256 KiB，单来源最多扫描 4000 个目录、500 个技能和约 8 MiB 说明内容。不同路径的同名技能按来源区分。支持按来源扫描、停用、启用和移除。停用保留项目选择，移除清除该来源的授权，原文件不受影响。

文件变更后自动刷新。目录失效或监测不可用时可点重新扫描。Muse 已在原联调会话更新并回读 local_muse_connector 的「技能发现与授权」，按实时目录中的 name 和 url 读取技能。已通过合成样例和隔离窗口验证，未使用用户私人技能进行云端测试。

## 源码版 · Install.cmd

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

- 所有电脑地位相同。每台电脑配对一次。在共享项目中添加本机文件夹后，已核实旁聊的关联自动同步，无需逐台添加。各机独立审批。仅首次关联新旁聊时使用「添加旁聊」。没有本机目录也能浏览。切换左栏或打开旁聊不改变执行设备。明确切换设备后，新任务发往所选电脑，旧任务仍在原机查询。目标离线时不自动转发。
- 全局设置可扫描 Skills、配置 MCP、检查连接和日志。各项目分别选择允许使用的技能与服务工具。只读模式下部分能力不可用。
- 需要编辑时再改为智能批准。项目 Python、PowerShell 和本地 MCP 具有 Windows 用户权限，可能访问项目外文件和网络。只向可信服务开放所需资料。项目目录列表不能提供系统级隔离。
- 审批在桌面完成。任务等待时不要重复提交。退出桌面端会停止本机服务，后台 Serve 配置仍可能保留。重新启动会按连接偏好自动连接。
- 私网超时先检查两端私网连接、设备授权、443 访问规则和转发。502 检查本机 4097 服务。Muse 端 401 检查设备域名和凭据绑定。403 检查当前项目和授权。排障时只提供脱敏日志。
- 更新版本后在仓库根目录重新执行第 2 步的依赖安装。云端协议变更时重新发送新版安装文档，让 Muse 备份后更新原连接器。无需为普通更新轮换口令。

[返回顶部 ↑](#english)

[Runtime 2.3.0 / 运行时说明](docs/runtime-refactor-status.md)
