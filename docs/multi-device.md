# 多设备共享工作空间

1. 每台电脑登录同一 Tailscale 个人账号。在 Connector 的「连接」页确认 HTTPS 已转发到本机 4097，工具处于已连接状态。
2. 打开「全局设置 → 设备与同步」，填写本机设备名称，修改自动保存。每台电脑首次点「启用自动发现」，旧版配对设备也需切换一次。无需交换密钥或互填地址。
3. 在「我的设备」核对名称、地址和状态。启动后和每分钟拉取在线电脑各自的项目和旁聊索引。点「立即同步」主动刷新。未连上的旧设备显示「已缓存」。
4. 手动添加时输入对方的 Tailscale HTTPS 根地址，核对后点「添加并同步」。仅支持同账号同网络中可见的无标签个人节点，双方都需启用自动发现及 HTTPS 转发。

单击项目查看旁聊，再单击旁聊打开同一 Muse 会话，无需添加本机目录。已保存的会话使用 UUID，旧收藏仅有标题时需要在 Muse 侧栏唯一匹配。两台电脑都需要运行支持旁聊同步的版本。旧版只提供目录，更新后会在启动时重新发布旁聊索引。

默认 Muse-Inbox 在工作空间显示为一个项目，各电脑的原项目编号保留在对应目录位置中。普通同名项目分别保留。右键查看项目详情，可选添加本机工作文件夹，新增绑定默认逐次审批。没有本机目录时添加旁聊只建立共享收藏，不自动授予本机工具权限。各设备维护自己添加的关联，在来源设备移除后同步。文件、工具凭据、审批和 MCP 配置均留在各自设备。

## Muse 云端

同步启用后，已鉴权的 Muse 客户端默认可读取目录索引并保存云端副本，包括项目名、绝对路径、旁聊标题、会话 ID 和关联编号，不含消息正文或审批记录。每台电脑仍须在 Muse 单独绑定凭据、地址和完整设备 ID，悬停名称可查看 ID。关闭同步清除本机远端缓存，保留本机项目，不会撤回已有云端副本。

多设备入口 bin/multi_device.py 通过 GET /v1/catalog 核对 device.id 和 requireTarget 后带 X-Muse-Device 调用。目录接口为 GET /v1/workspace。缺少目标头的旧客户端调用工具会被拒绝。设备间发现接口仅供 Connector 使用，云端副本按调用更新。

## 验证

运行 node --test runtime/device-sync-smoke.cjs 验证模拟同步和网关。隐藏窗口测试 runtime/device-ui-smoke.cjs 需要支持 Electron 的 Windows 环境。真实双机连通性需另行核验。

## 旁聊执行设备

新版客户端登记时以实际打开并核对过的 Muse 旁聊 URL 中的 UUID 为 thread_id。云端 local_muse_connector 的 bin/multi_device.py 提供以下入口。云端技能由 Muse 独立维护，不随 Windows 安装包部署。

- register-thread 按 thread_id、connector_id、项目 prefix 登记。没有指定设备时只接受唯一匹配的已绑定设备。旧标题记录不能代替 UUID，需要重新登记。
- switch-thread 在核对目标设备的实时 catalog 和项目授权后切换当前旁聊。失败保留原选择。只切换新请求，不迁移进程或文件。
- thread-call 提交前保存路由快照。thread-task-status、thread-task-result、thread-task-cancel 使用原 thread_id 和 receipt-id 回原设备。提交结果不明时不要自动重发。
- 设备离线、原服务退出或授权失效时不能保证取回结果。设备同步不自动授予云端访问权限。

本地验证用 node --test runtime/route-id-smoke.cjs runtime/device-sync-smoke.cjs。云端离线验证用 python3 bin/multi_device.py self-test。双机验收仍需双方实时 catalog 可用，且目标项目已授权。
