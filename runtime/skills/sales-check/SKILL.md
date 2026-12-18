---
name: sales-check
description: 汇总本地演示订单，按成交口径核对净收入和笔数。
---
使用目录内的订单统计工具。净收入只计入 settled，pending 和 refunded 均排除。
返回成交笔数、人民币元金额（分除以 100，保留两位）和工具给出的数据指纹。
