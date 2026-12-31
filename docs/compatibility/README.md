# 0.9.2 兼容性验收

本目录维护文档样本回归、真机记录和本轮[验收报告](acceptance-0.9.2.md)。0.9.2 是本轮任务名称，仓库包版本继续由发布流程管理。本轮优先复用现有文件，不下载外部文档。

执行前需要 Node.js 22、已安装的仓库依赖，以及本机 Chrome 或已安装的 Playwright 浏览器。脚本不会安装浏览器。仓库样本的来源、页数和警告基线见[样本清单](samples.md)。

构建及验证使用独立副本。以下命令在仓库根目录创建副本，并为工作区依赖保留指向副本的链接。外部依赖复用当前安装结果。

~~~sh
odp_compat_root="$(mktemp -d "${TMPDIR:-/tmp}/odp-compatibility.XXXXXXXX")"
rsync -a --exclude=.git --exclude=node_modules --exclude=dist --exclude=target --exclude=outputs \
  "$PWD/" "$odp_compat_root/"
mkdir "$odp_compat_root/node_modules"
for odp_dependency in "$PWD"/node_modules/* "$PWD"/node_modules/.bin
do
  case "${odp_dependency##*/}" in
    @open-doc-preview) ;;
    *) ln -s "$odp_dependency" "$odp_compat_root/node_modules/" ;;
  esac
done
mkdir "$odp_compat_root/node_modules/@open-doc-preview"
for odp_workspace in core sdk viewer react vue
do
  ln -s "../../packages/$odp_workspace" \
    "$odp_compat_root/node_modules/@open-doc-preview/$odp_workspace"
done
cd "$odp_compat_root"
pnpm run build
node --test tests/unit/compatibility*.test.mjs
node tests/compatibility/run.mjs
node examples/mobile/device-check/check.mjs
~~~

样本回归支持以下选项。在上面创建的副本根目录执行。

~~~sh
node tests/compatibility/run.mjs --browser all
node tests/compatibility/run.mjs --browser firefox
node tests/compatibility/run.mjs --dir "/absolute/path/to/authorized-documents" --browser chrome
~~~

默认使用 Chrome。可选值为 `chrome`、`chromium`、`firefox`、`webkit` 和 `all`，也可用 `BROWSER_CHANNEL` 设置默认值。`all` 依次运行 Playwright Chromium、Firefox、WebKit。Playwright WebKit 的结果仅代表该测试内核，iOS Safari 和 WKWebView 需要实际设备记录。

`--dir` 使用指定目录里的支持格式文档，递归遍历子目录。文件顺序按文件名排序，但文件名和目录名只在本地内存中用于读取。隐藏项、Office 锁定文件、不支持的格式及符号链接会跳过。空目录或只有跳过项的目录返回退出码 2。用户目录中任何无法打开的文档均计入失败，加密文档同样如此。只有仓库固定的加密 PDF 用例允许按预期拒绝。

每个样本使用新的浏览器上下文。脚本分块读取原件，再创建固定名称、固定修改时间的浏览器 File，随后通过公开 SDK 打开。检查覆盖格式回执、页数或工作表数、首屏视图、末页或另一工作表的位置。仓库已知样本还检查正文非空或画布着色，并限制新增警告。用户文档可以合法包含空白页，因此自选目录只检查视图存在与导航结果。脚本不判断与 Office 的逐像素一致性。

本地服务只监听 `127.0.0.1` 的随机空闲端口，仅提供 SDK、预览页面和静态依赖。文档目录不会挂载到 HTTP 服务。浏览器请求限制为这些静态资源，服务端拒绝其他路径和非 GET 请求。诊断上报和原件缓存在测试实例内关闭。原件只在本机 Node 与浏览器进程之间传递，报告不写入文件名、路径、修改时间、文档标识、工作表名、正文、截图、警告原文、异常堆栈或文件摘要。

报告生成在副本的 `target/compatibility/`。仓库样本使用 `fixtures-<browser>.json` 和同名 Markdown，自选目录使用 `local-<browser>.json` 和同名 Markdown。同类同浏览器的下次运行会覆盖报告，需要保留多轮时先复制报告。原始 JSON、Markdown 和设备记录放在 `target/compatibility/reports/<日期>/` 或 CI 构建附件中，文档目录只保留验收摘要和样本说明。编号仅对应本轮按序遍历的条目，不保证目录改动后仍指向同一文档。

退出码含义如下。

| 命令 | 0 | 1 | 2 |
| --- | --- | --- | --- |
| `run.mjs` | 所有文档满足检查，允许基线内警告与仓库指定的预期拒绝 | 至少一份文档失败或超时 | 参数、目录、构建、浏览器或报告写入导致无法完成 |
| `devices.mjs` | 至少一条完整真机通过记录，且输入中没有待验证或真机失败 | 无真机通过，或存在待验证或真机失败 | 记录格式、文件读取或输出无效 |

单份样本的加载、解析和导航合计最多 60 秒。打开耗时从调用 SDK 到返回计算，不含 Node 读盘和浏览器间传输，也不代表真机内存或稳定性能基准。

真机操作见[移动端自测说明](../../examples/mobile/device-check/README.md)。操作人在实际设备完成检查后，点击「导出验收记录」得到 `device-record.json`，再在副本中汇总。

~~~sh
node tests/compatibility/devices.mjs "/absolute/path/device-record.json"
node tests/compatibility/devices.mjs "/absolute/path/android-record.json" "/absolute/path/ios-record.json"
~~~

汇总写入 `target/compatibility/devices.json` 和 `devices.md`。表单仅接收环境、通用型号、版本、固定检查状态和进程峰值，不附带原件。它依赖操作人的如实确认，无法替代设备实验室的证据审核。自动化检测到 `navigator.webdriver` 或地址带 `?simulation` 时，记录固定为模拟。汇总程序始终将模拟单列，旧的六项结果 JSON 不能作为完整真机记录导入。

主流程可以在根目录增加下列 pnpm 脚本。本任务不修改根目录配置。

| pnpm 命令 | 脚本内容 |
| --- | --- |
| `test:compatibility` | `node tests/compatibility/run.mjs` |
| `test:compatibility:devices` | `node tests/compatibility/devices.mjs` |
| `test:device-check` | `node examples/mobile/device-check/check.mjs` |

CI 适合在已有构建完成后，先运行 `node --test tests/unit/compatibility*.test.mjs`，再按 Chromium、Firefox、WebKit 三项矩阵执行 `node tests/compatibility/run.mjs --browser <engine>`。Chrome 可用的任务另跑移动端模拟脚本。保存对应的 `fixtures-<engine>.json`、同名 Markdown 和 `device-simulation.json` 作为构建附件。模拟记录只验证流程，CI 不生成真机通过结论。私有样本目录和手工设备记录由本地验收管理，不作为默认 CI 输入或附件。
