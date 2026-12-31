# 0.9.2 本地兼容性验收记录

2026-12-31 在 macOS 本机的独立临时副本完成本轮回归。最后一轮构建前已重新同步主项目源码，保留本任务的测试与文档。使用 Node.js 22.23.1、Playwright Core 1.61.1 和本机已安装的浏览器。0.9.2 为本轮验收任务名称，本轮构建读取的仓库包版本仍为 0.1.0。

固定样本共 18 份，其中 5 份来自现有软件导出文件、7 份来自现有生成器、5 份为现有附件，另有 1 份加密 PDF 负向用例。可正常打开的格式涉及 DOC、DOCX、XLS、XLSX、PPT、PPTX、PDF、Markdown、TXT、JSON、CSV、PNG。来源与预期值见[样本清单](samples.md)。

| 浏览器配置 | 实际版本 | 打开成功 | 基线内有警告 | 按预期拒绝 | 失败 |
| --- | --- | ---: | ---: | ---: | ---: |
| Chrome | 159.0.8154.113 | 17 | 4 | 1 | 0 |
| Playwright Chromium | 149.0.7827.55 | 17 | 4 | 1 | 0 |
| Playwright Firefox | 151.0 | 17 | 4 | 1 | 0 |
| Playwright WebKit | 26.5 | 17 | 4 | 1 | 0 |

本轮原始 JSON、Markdown 和设备记录归档在本地忽略目录 `target/compatibility/reports/2026-12-31/`，不随源码分发。复跑方式与 CI 附件要求见[兼容性说明](README.md)。

每次打开经过本地 File、公开 SDK、生产构建的预览页与渲染器。检查包含页数或工作表数、视图存在、已知样本的非空画面、末页或另一工作表定位、已知警告上限，以及加密 PDF 的 `PASSWORD_REQUIRED`。已有警告涉及两份 XLS、一份 PPT 和混排 PDF，报告保留其数量。

| 验证入口 | 结果 |
| --- | --- |
| `pnpm run build` | 在临时副本成功构建 |
| `node --test tests/unit/compatibility.test.mjs` | 6 项通过，覆盖目录扫描、服务端资源范围、匿名字段投影、样本基线和真机判定 |
| `node tests/compatibility/run.mjs --browser all` | 三内核各 18 项满足预期 |
| `node tests/compatibility/run.mjs --browser chrome` | Chrome 18 项满足预期 |
| `node examples/mobile/device-check/check.mjs` | 320 × 640 触屏模拟通过，核对原有六项、命名空间隔离、配额降级、窄屏表单和模拟来源 |
| `node tests/compatibility/devices.mjs target/compatibility/device-simulation.json` | 输出 1 条模拟、0 条真机通过，返回预期退出码 1 |
| 范围内 JavaScript 的 ESLint 与 Prettier 检查 | 通过 |

自选目录入口另在临时合成文件上完成两轮验证。第一轮递归打开 5 份文件，包含大写扩展名、`.markdown` 别名、JSON、TXT，以及 53,478,064 字节的 PDF。Markdown 中的外部图片地址由解析器禁用并产生警告。第二轮加入超限 TXT、损坏 JSON、损坏 PPTX 和加密 PDF，结果为 3 份打开、4 份失败，命令返回退出码 1，并继续检查了失败项之后的文件。空目录和不存在的目录返回退出码 2。原件的文件名、目录名及正文放入同一个可识别测试标记，检查确认标准输出、标准错误、JSON 与 Markdown 报告均不包含该标记。

这些合成文件只验证批量入口、分块读取和输出字段。它们没有扩充真实业务文档的兼容性结论，文件与临时验证脚本没有复制回项目。固定仓库样本回归和单元测试可按[复跑说明](README.md)重复执行。

本轮移动端只有 1 条浏览器模拟记录，真机通过为 0；模拟记录和汇总结果随原始报告归档。汇总将来源为模拟的全绿自动结果保留为模拟。为了支持存储接口差异，配额估算不可用时允许通过实际缓存写入、重开和清理验证降级。

| 实际设备环境 | 型号、系统和内核 | 人工操作与进程峰值 | 真机结论 |
| --- | --- | --- | --- |
| Android WebView | 待记录 | 待测 | 待验证 |
| iOS WKWebView | 待记录 | 待测 | 待验证 |
| Android Chrome | 待记录 | 待测 | 待验证 |
| iOS Safari | 待记录 | 待测 | 待验证 |
| Flutter Android / iOS | 待记录 | 待测 | 待验证 |
| uni-app Android / iOS | 待记录 | 待测 | 待验证 |

真机验收表已补充选文件、取消、后台恢复、旋转与缩放、清理后重开、进程回收、保存导出和大文件峰值与退出回收。完整通过需要操作人确认真机、型号和版本齐全、实际完成固定项目并记录进程峰值。表单与汇总只提供记录流程，无法独立证明物理设备身份。操作步骤见[移动端说明](../../examples/mobile/device-check/README.md)。

本轮没有使用用户私有业务原件，没有设备进程内存测量，也没有与 Microsoft Office 参考渲染逐页对比。打开耗时仅作本轮观测值。本报告不覆盖真实 Safari、实际原生容器、打印机、系统文件授权、进程回收和老版本浏览器。已有全量浏览器、SDK 消费项目、打包、CI、容器与主回归由主会话统一验收。

主会话需在根目录整合 `test:compatibility`、`test:compatibility:devices` 和 `test:device-check` 三个 pnpm 脚本，以及构建后的三内核 CI 矩阵和脱敏报告附件。具体命令见[兼容性说明](README.md)。本轮修改仅涉及 `tests/compatibility/`、`tests/unit/compatibility.test.mjs`、`examples/mobile/device-check/` 和 `docs/compatibility/`。
