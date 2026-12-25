# 本机 MCP

从项目根目录启动 Muse-Desktop.cmd。全局设置可管理、刷新、删除各项服务。选择项目后在 MCP 页逐项授权。首次注册只读取工具清单。删除后不会随启动重新添加。要重新导入，在根目录运行以下命令，把所需的单条配置粘贴到设置中的 MCP 配置框并测试保存。

```powershell
node -e "for(const config of require('./MCP/catalog.cjs').configs)console.log(JSON.stringify(config))"
```

三个自装 stdio 服务分别使用 background、light、rdp 目录下的 server.mjs，依赖 runtime 的 Node 模块。原生程序在对应目录按需编译。现有旧版子会话如要共享，请在子会话中运行当前版本的 rdp/Muse-rdp.exe。登录和共享只能由本人完成。

可选的 [Windows-MCP](https://github.com/CursorTouch/Windows-MCP) 0.8.5 安装在 windows-mcp/.venv，由 serve.py 禁用遥测和后台焦点监听，只开放 Snapshot、Screenshot、Click。它作用于主桌面，不能当作子会话的后备。除非需要操作主桌面，请保持未勾选。虚拟环境不随源码分发。

所有服务遵循项目审批模式。智能批准的 30 分钟授权对同一连接的所有对话和该工具的不同参数有效。断开连接可以提前撤销。

本地源码的 RDP compact 通过初始工作台自动打开共享窗口，需本人确认共享。关闭查看器或 stop 会请求该工作台正常注销，status 为 logged_off 才确认结束。reuse 不注销。MCP 通道意外断开保留查看器，需在窗口内保存并关闭。
