# Muse Connector 2.3.0 运行时

Windows x64，支持从 2.2.4 升级。

## 桌面和网关

桌面启动连接时，supervisor.cjs 先通过 Windows 命名管道查找已有 Supervisor。双方用用户数据目录 runtime-state 下的随机控制密钥互相验证，密钥不进入命令行。独立 Node 进程持有 Gateway，Gateway 保留各项目的常驻执行器。进程崩溃时退避重启，连续失败超过四次或配置更新未确认时停止，避免恢复不确定的权限。重启不恢复会话授权。

自动连接开启或有已跟踪执行任务时，关闭桌面会断开控制界面。网关拒绝新 POST，已接受任务继续，空闲后至多等待两分钟再退出。重开界面会检查设备和项目配置并恢复审批。明确断开、配对重置和安装更新走停止流程。此版本不注册 Windows 系统服务，关机不保留进程。

## 云端 local_muse_connector

- 安装匹配的 Muse-Connector-Cloud-2.3.0.zip 后使用 multi_device.py thread-call。每次新操作传独立的 --request-id，重试同一操作沿用它。重复提交返回旧回执，参数或目标不一致则拒绝。
- 45 秒内复用私有目录，过期后向原设备请求 /v1/catalog/revision。版本改变才下载全量目录。换设备、登记旁聊强制实时检查。未提供版本的旧网关继续全量刷新。执行仍由原网关实时校验。
- 写入在同一 thread-routes.json 的文件锁内预留。不同设备同一 logicalKey 的冲突写入先查原设备回执，确认结束才放行。不同项目可并行。旧目录只能按 connector_id 协调。直接 HTTP、旧 call-tool、独立状态文件和 Connector 外的写入不受此锁约束。
- SQLite 保存项目键、任务 ID、类型、状态和时间，不保存命令、文件内容、输出或授权。已结束记录保留约 30 天，待核对状态保留。重启后通过原回执查询。未执行的审批或队列任务标为 cancelled，执行中断标为 uncertain。仅在用户核对原设备确认停止和实际副作用后，使用 thread-reconcile --thread-id <UUID> --receipt-id <ID> --confirmed-stopped。此命令只解除占用。

## 验证与上线

Windows 使用 node runtime/supervisor-test.mjs --pipe 测试实际网关 HTTP 处理器、审批、终端、界面重连、网关崩溃和账本恢复。不带 --pipe 使用回环 TCP。运行 python -B muse-cloud/test_runtime_cache.py、python -B muse-cloud/build.py 和 python -B muse-cloud/test_cloud.py 验证云端。发布工作流已加入专项测试。

## Windows 自动更新

从旧桌面升级到本版时，旧程序仍走 /RESTART。新安装器最多等待 60 秒，同时检查主程序、内置 Node、工作空间与三种桌面程序。遇到 previous 或 incoming 残留且现有安装通过结构检查时，先改名为 recovery-时间标识-原目录名，保留文件。无法继续时显示提示。

从包含新助手的安装版发起后续升级时，先等待任务和审批处理完，再确认下载。下载后再次检查任务，独立更新助手从应用数据目录启动，等待安装目录下的进程退出，记录 PID 和路径，不按名称强制结束程序。再次校验安装包，调用 /S /MANAGED，保留 previous，核对磁盘版本并等待新版桌面初始化确认。版本不匹配或新版提前退出时，如备份匹配且无进程占用，尝试恢复旧目录并重新启动。确认超时时保留现场。增量校验失败后下一次检查优先提供完整包。

设置 → 常规 → 查看更新记录可定位 updates.log。更新结果保存在应用数据目录的 update-result.json。不要上传日志正文。

## 常规设置与配对包

全局设置默认打开「常规」。关闭到托盘和最小化到托盘默认关闭，可分别开启。隐藏窗口后当前连接和审批规则保持不变。点击托盘图标或再次启动可恢复窗口，右键选择「断开并退出」停止连接。启动时自动连接移到常规页，保留原值。仅桌面提供这些操作。

源码候选版读取 release-win/candidate.json，运行 python -B muse-cloud/build.py 后执行 python -B muse-cloud/test_cloud.py。正式构建的版本来自 release-win/release.json，构建和测试均使用 --release，配对入口读取安装包的版本。文件名为 Muse-Connector-Cloud-<版本>.zip。


新旧网关混用时，同一项目应避免跨设备并发写入。
