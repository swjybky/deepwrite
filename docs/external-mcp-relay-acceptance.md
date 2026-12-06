# 对外 MCP 桌面接入验收

2026-12-06 在 macOS arm64 上，DeepWrite 1.9.8 的两个隔离桌面实例通过 HTTPS/WSS 连接独立 Go relay。真实 MCP 客户端完成了配对、初始化、读写、续期、吊销和断线恢复。40 项工具的完整描述与改动前 stdio 快照逐项一致。实验开关默认关闭。

**剩余的跨项目限制**　同一 grant 的四个普通流槽都在等待本机审批时，真实 relay 对 `stop_agent_run` 返回 HTTP 429 / `OVER_CAPACITY`，同一条件下取消通知返回 202。公网项目 `internal/mcphttp/http.go:219` 的保留槽匹配名称是 `stop_agent`。现有桌面注册名是 `stop_agent_run`。桌面已按实际注册名实现和测试保留槽校验。公网项目需要对齐名称后再次执行满载停止用例，才能关闭此项发布门槛。验收使用已有 relay 二进制，修改范围限于桌面项目。

## 真值与环境

| 项目 | 本次取值 |
| --- | --- |
| 桌面实现 | `ff5cbc7f` 隧道协议，`5e226acd` 共享处理器和权限，`76a6108c` 配对与桌面设置，`707572ef` 设备名 |
| 桌面基线 | `74a086ff`，本机 stdio bridge 接入隔离 control socket |
| 桌面实例 | `pnpm -s dwtest` 的 `relay-mvp`、`relay-parity`，各自独立 profile 和作品目录 |
| 公网栈 | 已编译 Go relay，独立临时 SQLite 状态、loopback 管理入口和 TLS 代理。测试 CA 仅在验收进程中受信 |
| relay 可执行文件 SHA-256 | `806ec1160c464b8aa9fdd1cb7f7e89b2770c4bf3c986ff0b2138fd31182f26df` |
| 协议 | `dw-mcp-tunnel.v1`、MCP `2025-11-25`、SDK `1.32.2` |
| 向量 SHA-256 | `603dcb0354c1ca2c1cdbdd4bda8a093043ff6edb2138be1fe38e1e24ca5e6ae6` |
| 错误表 SHA-256 | `cbf63f830cf76dc479222242e370552a05782c0dcf6c72a410a67ce30f2cdea2` |

桌面测试在同级 relay 仓库可用时直接读取其向量并校验发布快照字节。独立 CI checkout 使用随桌面提交的同版快照。跨语言测试覆盖 16 组编码、8 组线级拒绝、5 组序列拒绝。真实 WebSocket 补测覆盖中文跨 DATA 分帧、响应窗口停顿时处理心跳、租约逾期、撤销执行门、回执顺序及断流后释放额度。

## 实测结果

| 路径 | 观察结果 |
| --- | --- |
| 配对与密钥 | 管理员创建设备，签发一次性配对码和带到期时间的 grant。桌面确认可信服务后上线，并在重启后用系统加密存储恢复绑定。配对码重复兑现、grant 充当设备密钥、重复使用隧道票均为 401。另用设备密钥直接配对成功，吊销该密钥后设备离线，取票为 401，原会话调用为 503。第二个连接抢占健康设备收到 `conflict`。 |
| 初始化与目录 | 首次访问在桌面请求所有者批准。初始化返回 200 和会话头，初始化通知返回 202 空体。SDK 客户端列出 40 项，名字、title、description、输入 schema、annotations 均与真实 stdio 一致。已授权 GET 为 405；DELETE 后旧会话为 404。 |
| 工具行为 | 两个真实入口逐项调用全部 40 项。在所选输入下，18 项在两端都成功，业务结果顶层字段一致；22 项在两端都产生领域拒绝。缺失作品的更名、预设试运行查询、跨 grant 回答运行问题三项，远程先执行目标读取或归属校验，具体拒绝码有差异。逐工具记录在 `parity/matrix.json`。 |
| 中文与流式输出 | 本机批准写入含中文及非 BMP 字符的 306,000 字节正文。客户端以 SSE 分两页读完，重组后逐字节一致。旧 revision 写入返回 HTTP 200、`isError:true`、`external.stale_revision`。 |
| 所有者保护 | 未带确认字段的永久删除被输入 schema 拒绝，RPC 错误为 -32602。拒绝更名后原名保留。真人确认前再修改目标、长篇预览后再修改结构，均返回修订冲突。 |
| 运行归属 | 第二台电脑使用仅监听 loopback 的模型服务。桌面实际启动智能体运行，另一个 grant 不能读取、答复或停止。主人在设置页转授指定运行后，原持有人失去控制，新持有人读到运行并成功停止。 |
| 续期与吊销 | 续期保留 Token，版本 1 升为 2。旧会话 404，同一个 Token 重新获批初始化成功。吊销时有写请求正在等待桌面确认，该请求和随后的十个请求均为 401；设备保持在线。管理 API 给出当前版本的 `desktop_confirmed` 回执，关联 trace 为 `ZfX7TLznBh7xQh7cWFXttg`。 |
| 到期与隔离 | 短期 grant 到期时，待批准写入返回 401，作品保持原状。跨 grant 复用 session、用第二台设备的凭据访问第一台均为 404。两台同时在线时各自读取自己的作品。 |
| 断线与重启 | 管理端切断 WSS，桌面自动重新注册；旧会话为 404。真实 relay 重启使此前未使用的票失效，旧会话仍被拒绝。测试代理在业务写入成功后丢弃整个下行 HTTP 响应，重新连接后该合成作品恰有一部。单独暂停隔离连接器模拟休眠，42.172 秒后设备离线；恢复后旧会话为 404，新初始化为 200。 |
| 桌面重启交接 | `waitForReady:false` 返回 `restarting:true`；默认等待模式经一次性本机挑战接回原连接器，返回不同的新 Main PID、`restarted:true` 和实测 `rendererReady:true`。有活动运行时普通重启返回 `external.busy`。拒绝带 force 的确认后桌面继续可用。 |
| 本机独立开关 | 关闭 stdio 后本机 socket 不可用，远程状态与作品查询仍成功。设置页显示操作系统设备名和绑定 UUID。v1 配对与注册应答未提供管理员设置的设备别名。已核对在线页的 MCP 地址、Codex 配置模板及环境变量占位符，未回读系统剪贴板。设置页支持断开、重连、检查授权、清除本机配对。清除后本机配置仅剩关闭标记，管理端显示设备离线。 |

## 并发与时延

基线中首次 stdio 初始化含启动为 184.32 ms，单次状态调用请求 97 字节、响应 226 字节。

同一主机、隔离数据、预热 5 次后连续读 30 次 `get_app_status`。同一轮 stdio 的 p50/p95 为 0.18/0.32 ms，TLS `healthz` 为 1.60/1.87 ms，经 relay 的 SDK 调用为 4.03/9.53 ms。包含桌面鉴权、远程审计和实际工具执行。公网距离、不同硬件和多实例部署需另行测量。

四个 grant 各发四个并发中文正文读取请求，其中一个客户端延迟消费 SSE。16 个请求均返回 200，合计读取 2,477,632 字节，最慢首个响应头为 22 ms，最慢请求在 339 ms 完成。连接器 RSS 在开始前、负载中采样峰值、结束后 1.5 秒分别为 81,856、113,680、114,080 KiB。独立窗口测试验证中断后新流可重新使用原字节预算。另取一轮 10 波、每波 4 条并发正文读取。RSS 从 103,360 KiB 起步，波间最高采样为 171,616 KiB，空闲 5、30、60、90 秒后依次为 97,648、68,160、64,400、66,048 KiB。这一轮空闲后的 RSS 已回落至起始采样以下。

## 验证与证据

证据根目录为 `~/.deepwrite-verify/evidence/2026-12-06-external-relay/`。本次实验使用合成稿件、临时凭据和独立 relay 状态。macOS 隔离测试启动器在受控重启后退出。先通过 PID 和真实 HTTP 结果验证新 Main 接回连接器并等到 rendererReady，再恢复 dwtest 启动器完成后续交互。两台桌面的最终 `dwtest logs --errors` 检查均返回 `clean:true`。检查 20 份日志和本机授权状态文件，未检出完整凭据或合成正文标记。两个 profile 的审计各有 195、68 个不同 traceId 可与 relay 日志直接关联。验收后已停止两个隔离桌面和 relay，并清理临时状态、证书私钥和测试凭据。

| 文件 | 内容 |
| --- | --- |
| `01-before.png`、`02-disabled.png` | 改动前设置页与默认关闭状态 |
| `03-online.png`、`04-grant-approval.png` | 已连接配置、首次本机授权对话框 |
| `stdio-tools.json`、`stdio-baseline.json` | 原始 40 工具完整目录与本机基线 |
| `relay-acceptance.jsonl`、`relay.log` | HTTP 状态、回执、重启、资源测量与服务端 trace |
| `parity/matrix.json`、`parity/scenarios.jsonl`、`harness/`、`parity/harness/` | 两个真实入口的逐项调用、隔离场景及复跑脚本 |
| `ui-errors.json`、`soak-ui-errors.json`、`parity/ui-errors.json`、`log-privacy.json`、`audit-summary.json` | 桌面错误日志、凭据与正文标记检查、跨进程审计 |
| `verify-fast.log`、`verify-related.log`、`focused-tests.log`、`shared-vectors.log`、`stdio-regression.log` | 静态检查、协议、SDK、安全边界及归属测试 |
| `production-build.log`、`production-runtime.json` | 生产构建、渲染启动预算、连接器与打包模块依赖核验 |

`pnpm verify:fast` 全项通过。相对基线重跑的快检覆盖 14 个直接测试文件；`pnpm verify:fast --related --base 74a086ff` 对 42 个关联目标通过。隧道、处理器、权限、密钥、打包入口与交接的专项测试 8 个文件共 60 项通过，本机工具与共享业务回归 18 个文件共 229 项通过。上述范围有重叠。生产构建 `pnpm build` 通过，并遍历构建目录校验了 537 个文件条目、46 个运行时模块。发布目标包含 Windows 与 Linux，本次桌面实机和系统密钥库验证在 macOS 完成。
