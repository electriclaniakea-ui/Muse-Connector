# PowerShell 接入评估

## 项目检查

桌面端通过 inspect_environment 检查 Windows 环境和项目。智能批准下自动执行日常检查。所有 Muse 对话共用当前项目。

|你对 Muse 说的话|inspect_environment 的 arguments|成功返回的示例|
|---|---|---|
|查一下 Windows PowerShell 版本| `{"operation":"version"}` | `5.1.19041.6456` |
|看看这个目录用了什么项目清单| `{"operation":"project_markers"}` | `package.json` |
|查资料目录及下面两层最大的十个 PDF 和 Word| `{"operation":"project_files","directory":"资料","depth":2,"extensions":["pdf","docx"],"sort":"largest","limit":10}` | 匹配数量、总字节、当前页文件 |

第一项实际运行 `$PSVersionTable.PSVersion.ToString()`。第二项仅检查 package.json、pyproject.toml、requirements.txt、Cargo.toml 和 go.mod 是否存在。未命中返回 none，不能据此推断项目为空。结果不包含完整路径、文件内容或依赖列表。检查范围只有选定项目的根目录。

project_files 支持组合目录、深度、扩展名、名称包含和最小字节数。可按名称、大小或更新时间排序，然后用 offset 和 limit 分页。每次调用重新读取元数据。扫描有 12000 项上限，达到时 scan_truncated 为 true，汇总只代表已扫描范围。

本机按操作名选择 [固定脚本](powershell.mjs)。项目文件查询先从当前目录取得限定范围的元数据，再把数据交给 PowerShell 排序和汇总。审批页显示查询条件。读操作返回 completed 时，从 output 读取结果。只有 pending 才需等审批并用 task_status 查询。

支持相对项目路径，跳过链接、隐藏目录和常见凭据文件名。运行 node runtime/powershell-test.mjs 可复验。

## 未来扩展选项

|机制|适用位置|限制|
|---|---|---|
|[PSScriptAnalyzer](https://github.com/PowerShell/PSScriptAnalyzer)|开源静态检查器，检查本地维护的脚本及自定义规则|没有告警也不能据此授权执行|
|[AMSI](https://learn.microsoft.com/en-us/powershell/scripting/security/security-features?view=powershell-7.7)|PowerShell 将脚本块交给已注册的反恶意软件扫描器|扫描结果不代表操作符合用户意图|
|[JEA](https://learn.microsoft.com/en-us/powershell/scripting/security/remoting/jea/overview?view=powershell-7.5)|按角色限制端点内可见的命令和函数|仅在配置的会话生效，端点运行身份需要最小权限|
|[App Control 和受限语言模式](https://learn.microsoft.com/en-us/powershell/scripting/security/security-features?view=powershell-7.7)|由系统策略限制脚本和语言能力|影响范围可能超出本应用，需独立评估|
|脚本块日志|用于事后审计|不会阻止执行，日志可能含敏感内容|

今后新增操作应继续采用具名工具。仅接受枚举参数，绑定本机维护的固定函数，优先用原生 API。不要将任意脚本文本拼进命令行。确实需要 PowerShell 时再评估低权限 JEA 端点。保留逐次审批、超时、输出限额和结果脱敏。禁止让项目目录中的脚本或配置自行扩展许可范围。
