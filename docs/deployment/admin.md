# 诊断管理控制台

默认的 [compose.yaml](../../compose.yaml) 只提供静态预览。要在浏览器中查看诊断趋势、筛选和导出记录，叠加 [compose.admin.yaml](../../compose.admin.yaml)。若只需在 Docker 日志中按编号检索，见[自托管诊断](configuration.md#自托管诊断)。两种模式共用服务名 `diagnostics`，请勿同时加载 `compose.admin.yaml` 和 `compose.diagnostics.yaml`。

## 本机联调

已按[本地运行](../../README.md#本地运行)安装依赖后，执行 `pnpm run dev:admin`。首次试用请在终端按提示为本次联调设置 12 至 256 个字符的临时口令，输入时不会显示。若已设置 `ODP_ADMIN_PASSWORD`，开发命令会沿用该值。

1. 访问[本机测试链接](http://127.0.0.1:4176/?url=%2Fodp-admin-missing.pdf)。预览页会请求一个不存在的 PDF，点「复制排障编号」。
2. 在[管理控制台](http://127.0.0.1:8091/)登录，进入「日志中心」，粘贴编号并点「查询」。可以查看 `HTTP_ERROR` 的排查建议、耗时和接收时间。
3. 按 Ctrl+C 关闭预览和管理服务。该命令只监听本机，使用内存数据库，停止后记录随之清空。预览页临时使用[只上报打开失败的配置](../../examples/diagnostics.config.json)，不会修改原来的 `config.json`。

可运行 `pnpm run test:admin` 检查登录、数据保存和清理、预览错误上报、筛选、分页及 JSON 导出。浏览器回归默认使用本机 Chrome。另有 `pnpm run test:admin:compose` 验证实际端口映射、故障时的静态预览和容器重建后的持久化，需要 Docker 和 Compose。

## 使用 Compose

在源码仓库根目录运行。若从 Docker 日志模式切换，先按需留存经批准的记录，再执行 `docker compose -f compose.yaml -f compose.diagnostics.yaml down`。删除容器会丢失本地日志，控制台不会导入旧日志。

管理员密码必填，长度为 12 至 256 个字符，无默认值。Compose 只从环境变量 `ODP_ADMIN_PASSWORD` 读取。以下 Bash 或 Zsh 函数每次从终端静默读取密码，避免明文进入命令历史。不要把密码写进公开的 `config.json`。

```sh
odp_admin_compose() (
  printf '请输入管理员密码 ' >&2
  IFS= read -rs ODP_ADMIN_PASSWORD </dev/tty || exit 1
  printf '\n' >&2
  export ODP_ADMIN_PASSWORD
  docker compose -f compose.yaml -f compose.admin.yaml "$@"
)

ODP_CONFIG=./examples/diagnostics.config.json odp_admin_compose up -d --build
```

**启动控制台不会自动开启上报。** 上面的 `ODP_CONFIG` 挂载整份[示例配置](../../examples/diagnostics.config.json)。已有站点请把其中的 `diagnosticReport` 合入原配置，改用该文件的路径，保留原有来源和容量限制。刷新预览页后生效。

- [预览页](http://127.0.0.1:8080/)默认使用端口 `8080`。[Nginx](../../docker/odp-diagnostics.inc) 只将 `POST /_odp/diagnostics` 转发到 `diagnostics:8090`。接收端口不向宿主发布。
- [管理端](http://127.0.0.1:8091/)只发布到宿主的 `127.0.0.1:8091`。`ODP_ADMIN_PORT` 可调整宿主端口，容器内仍为 `8091`。不要在公开预览站点代理管理页或管理 API。

## 直接运行源码

建议使用 Node.js 22.18 或更新的 22.x 版本。管理服务用内置 `node:sqlite` 读写数据库，Node.js 22 可能打印实验性功能提示。静态页面和服务均可直接从源码启动，无需编译预览器。在仓库根目录执行 `pnpm run admin`，等同于 `node services/admin/server.mjs`。可通过环境注入 `ODP_ADMIN_PASSWORD`，或用 `ODP_ADMIN_PASSWORD_FILE` 指向仅服务账号可读的密码文件，二选一。已有密码文件时可这样启动。

```sh
ODP_ADMIN_PASSWORD_FILE=/run/secrets/odp_admin_password pnpm run admin
```

`ODP_ADMIN_BIND` 和 `ODP_LOG_BIND` 默认均为 `127.0.0.1`，`ODP_ADMIN_PORT` 默认 `8091`，`ODP_LOG_PORT` 默认 `8090`。另行部署预览页并开启上报，按[已有 Nginx 的配置](configuration.md#使用已有-nginx)转发到接收端，跳过单独启动接收器的步骤。

## 登录与查询

远程管理请使用独立的受限 HTTPS 站点，反代到管理端口，转发原始 `Host`（含非默认端口）。启动管理进程或执行 Compose 命令前设置 `ODP_ADMIN_SECURE_COOKIE=true`。

控制台使用共享管理员口令，可通过 `ODP_VIEWER_PASSWORD` 设置独立只读口令。登录后使用 HttpOnly Cookie，会话从登录起最多有效 8 小时，刷新不会续期。服务重启后需重新登录。只读会话只能访问概览、异常分析和日志查询。配置、告警、审计、会话吊销和日志导出均需管理员权限。

1. 在「运行概览」查看近 7 天或 30 天的趋势，在「异常分析」查看错误码排行、失败阶段和文件格式分布。接收端监听状态仅表示接收进程已打开端口，预览端上报和反代是否可用可通过下方的本机验收确认。
2. 文档打开失败时，请用户点「复制排障编号」。在「日志中心」输入完整的 24 位小写十六进制编号 `traceId`，点「查询」。也可组合级别、格式、阶段、错误码和日期筛选。日期按服务端接收时间的 UTC 自然日划分。
3. 点「详情」核对错误码和耗时。可手动刷新或开启每 15 秒自动刷新。「导出本页 JSON」只包含当前页。请限制导出文件的访问权限，用完后退出登录。

## 数据范围

示例的 `error` 级别只上报打开失败。将 `diagnosticReport.level` 改为 `warn` 后，成功预览有警告时还会上报警告总数。一次汇总在概览中计为一条警告记录。上报不包含完整的成功次数，无法据此计算失败率。

概览和异常分析会显示实际接收时间范围，范围下限取所选日期与滚动保留期的较晚者，上限为本次查询时刻。保留期以外的日期不补零，首尾两日可能不足一天。图表中的零表示当前数据库在此范围内没有收到记录，无法证明预览端无错误或上报链路完整。

错误分布与排行的百分比分母均为该范围内收到的错误记录总数。耗时均值分别以对应级别的记录数为分母，按每条记录加权，不代表全部预览的性能。警告项数合计取已有 `warningCount` 相加，同时标明警告汇总记录数。没有样本时，耗时均值和警告项数为 `null`，页面显示「—」。控制台不计算成功率、失败率、活跃用户数或完整打开次数。

禁止采集个人数据。只允许[固定诊断字段](configuration.md#按排障编号查找)，不传文件、文件名、URL、正文、令牌或异常原文。请同时检查网关的访问日志设置。

## 告警管理

「当前浏览器告警」沿用本地偏好，只在当前浏览器中保存和显示。刷新间隔在「系统设置」调整。

「服务端告警」默认关闭。管理员可修改错误和警告阈值，点击「保存服务端规则」后共享给其他管理员。阈值必须是正整数，单位为收到的诊断记录数。服务端按 UTC 当日累计，一次包含多项警告的汇总也只计一条记录。启用或修改规则时会检查已收到的当日记录，随后在每条诊断接收时检查。关闭浏览器不会停止判定，不需要新增外部通知服务。

同一 UTC 日、规则版本和级别最多保存一条触发记录。触发时的计数、阈值和规则版本固定保存，页面显示保留期内最近 20 条。新一天会重新累计。启用后尚未收到某级别的记录时，该级别保持「待判定」，无法据此确认预览端是否开启了该级别上报。查询失败时，页面会标明旧数据并将当前状态显示为「待判定」。顶部铃铛会在管理页可见时刷新服务端状态。

规则、触发记录与诊断共用 SQLite。触发记录按 `ODP_ADMIN_RETENTION_DAYS` 清理，规则一直保留到管理员修改或数据库被删除。服务端只保存触发时间、UTC 日期、级别、规则版本、阈值和计数，不附加排障编号、文件内容或用户标识，也不外发邮件、Webhook 或其他消息。诊断和对应触发记录在同一个事务中写入，写入失败时接收端返回 503。

## 预览配置与历史

「预览配置」保留离线导入、校验、编辑和导出。初始草稿来自构建时的项目默认配置，进入页面不会自动把草稿保存到服务端。要恢复共享配置，点击「载入已保存配置」。导入的本地文件在明确点击「保存当前草稿」并确认前，仅在当前页面内存中处理。

保存前的确认框会展示将写入的完整 JSON。只保存公开部署配置，不要填入密钥、令牌或个人信息。含 `watermark.user` 的配置可继续离线编辑和导出，须移除用户标识后再进入共享历史。服务端独立校验格式、来源、容量和所有字段，保留原始缺省结构，不自动展开或放宽预览器限制。保存请求上限为 64 KiB。

每次保存会追加一个版本，保留最近 50 个完整快照，与诊断的天数保留期分别管理。可查看或下载指定版本、载入为草稿。回滚会以旧快照创建一个新版本并标明来源，同时替换当前编辑草稿。配置版本号表示管理端保存顺序，与软件版本无关。未保存草稿在离开配置页面后不会保留。

保存和回滚只更新管理数据库。配置上线仍需导出 `config.json`，按原静态站点或 Compose 挂载流程部署并刷新预览页。管理服务不会改写线上文件，也不会自动启用诊断上报。临时内存数据库下，页面会提示规则和配置在停服后清空。

多个管理员同时编辑时，规则修订号和配置基准版本用于检查冲突。旧基准提交返回 409，页面保留草稿并提示刷新核对。刷新配置历史不会替换当前草稿。保存规则、保存配置和回滚的审计仅记录时间、角色和操作枚举。审计写入失败时，相关更改一并撤销。

## 管理 API

以下接口仅在独立管理监听器提供，使用现有同源 Cookie 会话。所有响应带有 `Cache-Control: no-store`，写入需要 `Content-Type: application/json`。匿名访问返回 401，只读会话访问返回 403。

| 方法与路径 | 用途及请求字段 |
| --- | --- |
| `GET /api/alerts` | 返回当前 `rules`、`checkedAt`、UTC `date`、`error` 和 `warn` 状态，以及 `recent` 触发记录 |
| `POST /api/alerts` | 精确接收 `revision`、`enabled`、`errorThreshold`、`warningThreshold`，成功返回更新后的规则和判定 |
| `GET /api/config` | 返回当前 `version`、`config`、历史元数据 `history` 和保留数量 `capacity`。未保存时为版本 0、配置 `null` |
| `GET /api/config?version=N` | 读取指定快照，返回 `version`、`createdAt`、`restoredFrom` 和 `config`。版本不存在或已被清理时返回 404 |
| `POST /api/config` | 精确接收 `baseVersion`、`config`，追加版本并返回最新配置与历史 |
| `POST /api/config/rollback` | 精确接收 `baseVersion`、目标 `version`，目标须早于当前版本，成功返回追加版本后的配置与历史 |

告警的 `status` 为 `disabled`、`pending`、`below` 或 `triggered`。没有相应级别的记录时 `count` 为 `null`。配置与规则响应的 `temporary` 表示数据库是否为内存模式。未知字段、重复或无效查询参数返回 400，过期基准返回 409，超大请求返回 413。配置写入失败返回 503。

## 本机验收

以下步骤使用 Compose 默认端口和示例配置。

1. 运行以下命令。未登录访问管理端会话应返回 401，在预览端访问同一路径应返回 404。

   ```sh
   curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8091/api/session
   curl -sS -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8080/api/session
   ```

2. 在浏览器打开[不存在的测试文件](http://127.0.0.1:8080/?url=%2Fodp-admin-missing.pdf)，复制排障编号。文件请求应返回 404，诊断 POST 应返回 204。
3. 登录管理端，按编号查到「读取」阶段的 `HTTP_ERROR`，核对导出的 JSON 中有相同编号。浏览器网络面板中，登录和退出请求应返回 204，`GET /api/summary?days=7` 和按编号查询的 `GET /api/logs` 应返回 200。退出后刷新应回到登录页。
4. 进入「预览配置」，导入测试配置。取消保存确认后，历史应保持不变。确认保存后出现 v1。修改后再保存为 v2，回滚 v1 应追加 v3，导出内容应与 v1 一致。线上预览配置保持原值。
5. 在「服务端告警」将错误阈值设为 1 并保存。关闭管理页后，在预览页生成一条测试错误，再登录管理端核对触发记录。新建另一个管理员会话，以旧基准提交规则或配置应返回 409。

新增浏览器验收可在构建管理端后单独运行 `node tests/integration/admin-enterprise.mjs`，使用临时内存数据库和随机端口，覆盖共享规则、关闭页面后的触发、并发冲突、配置历史与回滚、空样本和窄屏布局。

## 保留与关闭

`ODP_ADMIN_RETENTION_DAYS` 默认为 30，可设为 1 至 365 的整数。按接收时间滚动保留，启动时及此后每小时清理过期记录。缩短期限可能清除旧记录。导出的文件需单独清理。

Compose 将 `ODP_ADMIN_DB` 设为命名卷 `admin-data` 中的 `/home/node/diagnostics.sqlite`。源码运行时默认为 `./target/admin/diagnostics.sqlite`，自动创建目录，服务账号需有写权限。

配置版本、告警规则和触发记录保存在同一数据库。升级前请按 SQLite 备份流程保留数据库。停服备份时一并考虑同目录的 WAL 文件。首次启动会新增所需表，不导入线上配置。删除命名卷或数据库会同时删除诊断、审计、规则和配置历史。

恢复静态模式时，先将预览配置中的 `diagnosticReport.enabled` 设为 `false` 并刷新页面。直接运行源码时，移除接收路由并停止 Node.js 进程。使用 Compose 时，在定义了上述函数的终端运行以下命令，保留命名卷并重新启动静态预览。已有站点请继续指定关闭上报后的 `ODP_CONFIG`。

```sh
odp_admin_compose down && docker compose up -d --build
```

## 常见问题

- **查不到编号。** 检查预览页实际加载的 `config.json`，确认已开启上报。清除其他筛选条件，核对 UTC 日期和保留期限。限流、断连或关闭页面都可能丢失记录，预览页不会补发。
- **诊断 POST 返回 502 或 504。** 用 `odp_admin_compose ps` 和 `odp_admin_compose logs diagnostics` 检查服务，确认密码长度、数据库目录权限及接收端口。接收器离线时仍可预览。
- **登录后仍提示未登录。** 核对会话是否过期、服务是否重启。使用 HTTPS 反代时检查原始 `Host` 和 Cookie，普通 HTTP 测试不要开启安全 Cookie。
