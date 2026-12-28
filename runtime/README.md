# Muse Connector 桌面版

从项目根目录双击 Muse-Desktop.cmd。选定要与云端 Muse 共享的文件夹，再点「连接本机工具」。旧版预设已退出桌面界面，旧项目首次载入使用智能批准。之前逐个选择的内置工具不再决定权限范围。项目、旁聊收藏、启用的技能与外部服务清单保留。请只选适合共享的目录。

## 审批

|模式|效果|
|---|---|
|全部允许|已开放操作自动执行。首次终端请求可单独批准，或明确允许本连接的所有宿主命令。|
|智能批准（默认）|普通读写、固定检查和隔离计算自动执行。内置工具的敏感操作和外部服务需确认。终端只按 Cherry 命令策略决定，允许时以当前用户权限运行|
|全部提问|读取清单、读取文件等业务调用也要确认。查看工具目录、技能说明和本次连接的任务状态除外|
|只读|只提供普通读取、固定表格分析和环境检查。禁止文件写入、自由代码和外部调用，不询问放行|

### 旁聊登记与身份诊断（本地源码候选版）

在项目里点「添加旁聊」，从列表选择一条，再点底部「确认添加」。可搜索旁聊标题，已添加的旁聊会标记，其他项目的旁聊可复用同一编号。网页同名且无法区分时，先改名再刷新。

确认后 Connector 会向目标旁聊发送关联编号、项目前缀和一次性回执码。Muse 保存并核对后返回回执。只有收到匹配的成功回执才显示「Muse 已确认保存」。忙碌、有草稿或未登录时可稍后重试。结果不明时点「查回执」，不会重复发送。历史关联不会自动群发。

关联编号可以跨旁聊共享，仅用于选择目标范围。首次登记前兼容原单项目模式。登记后自动提供所有已关联项目，解除最后一条关联后保持空目录。不要依据前台页面、标题、UUID 或普通请求头自动授权。

「请求身份诊断」只在手动开启后的 30 秒内统计已认证的目录和工具请求中常见身份字段的出现次数。不记录字段值，不影响审批。零次命中不能排除其他字段或代理封装。命中也不能证明字段可信。

每个项目记住自己的模式，同一连接的所有旁聊共享。更改审批模式、工作目录或 MCP 授权会重建受影响的项目服务，原审批和计算编号失效。已执行或已发往第三方的动作不会自动撤回。切换页面保留任务。每个项目最后一条关联解除时，该项目的服务和任务才会随之结束。技能更新原地刷新。断开不会删除云端已收到的资料。

智能批准通过本地参数、已解析文件名、操作种类、隔离执行器和更改规模判断，不会自动识别所有敏感正文。单连接自动额度按读取 100 项、编辑 10 个文件、新建 8 份报告、计算或检查 20 次计，达到限制后继续调用需确认。新建文件一律写入项目的 Muse-Output 子目录，不覆盖已有文件。外部程序具有当前用户权限，项目路径限制只针对内置工具。

## 给 Muse 的入口

点击「复制指令」粘贴到 Muse，随后直接描述任务。完整说明在[工作手册](MUSE-GUIDE.md)。工具目录 GET /v1/catalog 随当前连接返回 mode 和工具 schema。以 POST /v1/call 提交 name 和 arguments。pending 时只向用户提示需要确认的内容，批准后用 task_status 查询。普通读取直接返回数据，若读取需要审批，批准后从 output 解析结果。

|入口|范围|
|---|---|
|list_files、search_files|五层内按相对路径分页查找、指定文本检索|
|read_file、read_many|自动识别文本、PDF、Word、PPTX、XLSX。批读最多 8 份文本共 128 KiB|
|edit_files|UTF-8 TXT、MD、CSV。每文件最多 20 处唯一原文替换，每批最多 8 份。CSV 与大改动在智能模式下需确认|
|create_document|新建带章节的 Word，或凭已完成的表格计算编号生成带图报告|
|analyze_table|CSV 数值列统计或 XLSX 按指定两列分组求和。Excel 首个非空行作表头，隐藏行也计入。最多 5000 行数据、12 组，不支持公式、日期换算和百分比换算|
|project_python|独立 CPython 3.12.16，按项目管理依赖，可直接访问本机和网络。只读模式关闭。|
|run_python、run_javascript|离线 WebAssembly 计算。Python 支持显式传入项目文件副本和保存产物，JavaScript 用末尾表达式。文本结果限 8 KiB|
|inspect_environment|[Windows 环境和项目查询](POWERSHELL.md)，支持筛选、排序、分页和文件汇总|
|run_terminal|以当前 Windows 用户运行 PowerShell，支持完整命令及多行脚本。按四档模式判断终端审批，只读模式不提供|
|task_status|按当前连接中的请求 id 查询结果。旧调用名兼容相同权限判断|

文本单份上限 64 KiB，办公文档 16 MiB。PDF 仅文字层，PPTX 按 slide 编号，DOCX 取前 24000 字符，XLSX 预览前 50 行、每行 20 格。Python 3.12 WASI 使用应用自带运行时与依赖。保留 wheels 下的全部固定版本包。JavaScript 使用 QuickJS。两者都没有系统级虚拟机隔离。

## 项目 Python

Windows 版在 runtime/.python-local 下保存独立 uv、CPython、缓存和每个项目的虚拟环境。换机器或丢失缓存时，使用装有 uv 的 PowerShell 运行 runtime/setup-python.ps1。该脚本不注册系统解释器。项目根目录的规范路径决定环境，移动目录会初始化新环境。首次使用从本地缓存按 project-python.lock 安装默认包。断开、重启和切换对话均保留环境。项目 Python 通过 jupyter_client 和 ipykernel 启动独立的本机 Jupyter 内核。管理进程使用应用自己的 base 环境，代码在所选项目的解释器中运行。监听仅在回环地址，不启动 Notebook 网页服务。请用新版 setup-python.ps1 和 project-python.lock 安装依赖，旧项目首次调用时会从本地缓存补充内核依赖。

首次 run 省略 session_id，从 task_status 的 output.session_id 取回新会话编号。后续 run 带同一编号可继续使用变量、导入和 DataFrame，省略则新建独立内核。close 带 session_id 释放一个内核。同一连接最多四个内核，空闲 30 分钟自动退出。普通 Python 异常保留会话，超时、取消、撤权和断开会终止相应内核，已写入磁盘的文件不会回滚。连接内的任务仍按顺序执行。安装或卸载依赖后建议重开内核，以便重新加载模块。

输出包含 stdout、stderr、exitCode 和 truncated，保留表达式结果的文本表示。内核不提供交互式输入，图表通过 Agg 保存为文件。按本机可用字体优先选微软雅黑、黑体、Noto Sans CJK SC、宋体。HTTPS 使用 truststore 访问 Windows 信任库，保留证书及主机名校验。隔离 Python 仍无网络，每次调用都有独立内存 /tmp 供 openpyxl 等库暂存。

project_python 接受五种 action。list 查看包版本。run 传 code 和可选的 timeout_seconds（1–600 秒），当前目录是项目根。install 和 remove 传 packages 数组，每次最多 16 项。安装通过 PyPI 获取二进制 wheel，支持包名或精确版本，例如 colorama==0.4.6。卸载只传包名。安装可能改变其他依赖的版本，卸载不会自动清理间接依赖。初始化、包操作每步上限 120 秒。执行结果通过 task_status 获取，输出上限 64 KiB。

智能批准自动列包。首次执行可批准一次或选择「本次连接允许 Python 执行」，后者覆盖该项目当前连接的所有旁聊及计算会话。使用侧栏「撤销本次 Python 授权并结束会话」可停止运行和释放变量，停用该项目、切换模式或断开连接也会失效。安装、卸载工具仍需单独确认。获得宿主 Python 权限的代码本身也可能安装包或运行程序。全部提问逐次确认，全部允许自动执行，只读不提供此工具。虚拟环境隔离依赖，代码仍有当前 Windows 用户权限，可访问其他目录或联网，写入没有自动备份。PowerShell 中直接输入 python 仍由系统 PATH 决定。需要在受限文件副本中处理数据时使用 run_python。

## Windows 本机终端

Muse 用 run_terminal 提交 command。cwd 为相对项目的启动目录，默认为项目根。timeout_seconds 可设为 1 至 600 秒，默认 120 秒。可以提交一个任务的一组 PowerShell 指令，一次批准后按脚本执行。项目内启动目录会在执行前复核。

这个终端以当前 Windows 用户运行。命令可以切换目录、读写当前用户可访问的项目外文件、联网并启动其他程序。原文件改动立即生效，Connector 的文件编辑备份不覆盖终端产生的改动。子进程接收常见的 Windows 环境变量及 PATH。命令仍可能用当前用户已有的本地配置或登录凭据。

智能批准由 Cherry Studio v2.2.3 的本地命令策略 CLI 决定。允许时运行原始脚本，要求确认时只批准本次调用，拒绝时终止请求。引擎启动失败或超时会转为人工确认。安装项目依赖后，另在 cherry-policy 目录执行 npm ci --ignore-scripts。详见[模块来源及许可](cherry-policy/README.md)。

项目目录限定启动位置。Get-Content、Set-Content 和 Add-Content 默认使用 UTF-8，可通过 -Encoding 显式指定。全部提问逐次确认，只读关闭终端，全部允许可显式授权整个连接。

需要审批时显示完整命令、启动位置及最长时间。自动调用返回 running。结果在 task_status 的 output 里，包含 stdout、stderr、exitCode 和 truncated。请求状态包含 automatic 和 approvalReason。两路输出合计最多 64 KiB。命令非交互运行。停止、超时和断开会尝试终止命令进程树，不能撤销已执行的操作，也无法保证停止通过系统服务或别的方式脱离的进程。

## Python 文件任务

run_python 的 inputs 接收按文件清单取得的 id 和临时文件名 name。脚本通过 /inputs/<name> 读取。outputs 接收要交付的文件名，脚本通过 /outputs/<name> 生成。成功后返回 artifacts 相对路径，桌面交付记录也会显示这些路径。每个任务使用全新的内存文件系统，产物保存在 Muse-Output 的独立目录。失败或缺少声明的文件时不交付。

可用第三方库包含 openpyxl、XlsxWriter、PyPNG（import png）、mpmath、tabulate。用 XlsxWriter 时可开启 in_memory。项目不共享整棵目录，依赖离线从固定版本 wheel 加载并校验 SHA-256。没有 Pandas、NumPy、Matplotlib 或 pip。纯计算限时 5 秒，文件任务限时 30 秒，最多八个输入共 12 MiB、八个产物共 8 MiB。产物格式为 DOCX、PPTX、XLSX、CSV、PNG、JSON、TXT、MD。已有 Word 和 PowerPoint 可以用 Python 标准库 zipfile 读取和重打包，输出为新副本。

在项目根运行 node runtime/python-files-test.mjs 验证文件输入及成果交付。

## 文件恢复

智能批准仅自动修改普通 TXT 或 MD，单批最多 5 个文件，每个原文件至少 32 字节，改动量按删除与插入字节合计不超过 1024 字节且不超过原大小的 35%。自动修改前须写入并回读备份。修改前整批预检查，逐项再次核对并保存，中途出错尝试回滚，无法保证跨文件原子性。

连接可编辑项目，在交付记录点「恢复」，查看反向差异再确认。文件若已再次变化则拒绝恢复。恢复记录保存在桌面应用数据目录 MuseConnectorDesktop/.undo 的项目分区中，最多保留最近 30 份快照。快照为本机可读的原文副本，不是加密保险库。交付记录仅显示最近 30 项，移除项目不会删掉源文件。

## Skills、MCP 与测试

管理页扫描 runtime/skills、用户 .agents/skills 与 .codex/skills，选择哪些 SKILL.md 可由云端读取，不会自动运行附带脚本。外部服务单独[配置及授权](MCP.md)。收藏旁聊只提供导航，不产生新的访问边界。

在项目根目录运行 node runtime/runtime-policy-test.mjs 验证实际四档策略。旧版 start-skills-demo.cmd 是保留的独立演示，未启用桌面权限和自动执行。其余旧版单元测试仍覆盖适配器兼容路径。



## Windows 通知
源码入口 Muse-Desktop.cmd。启动时注册当前用户的开始菜单快捷方式。完成通知取决于 Muse 调用 notify_complete，15 秒冷却。审批通知仅针对队首，有效期两分钟，可批准一次或拒绝，支持持续授权时显示对应范围。点正文查看详情。审批摘要可能包含文件名、命令或工具参数，完成摘要来自可选的 summary。共享屏幕时请注意隐私。系统关闭通知时仍可在面板审批。
