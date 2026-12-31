# 公共 API 稳定性约定

本文供维护者与宿主接入方评审面向 1.0 的公共契约。当前包版本仍为 0.1.0，路线图阶段号与安装包版本分别管理。本文和本地检查结果不构成 1.0 发布结论。最终稳定范围、兼容差异与未验证项需要随候选包一起在[发布验收记录](release-checklist.md)中确认。

现行字段、错误码和配置行为以[包版本 API 文档](../api/0.1.0.md)及[部署配置](../deployment/configuration.md)为依据。以下清单保留已有调用约定。并行开发中的 SDK 扩展应在合并、文档和消费者验收完成后补入最终清单，本次固定历史用例未引用这些扩展。

| 公共面 | 拟保持的契约 | 本次检查范围 |
| --- | --- | --- |
| npm 根入口 | ESM 默认导出与具名 createViewer，displayOptionKeys，以及公开类型 | 候选入口元数据、历史调用、现有 JS 消费者和可选 SDK 根声明对照 |
| Viewer | element、ready、on、open、nextPage、prevPage、goToPage、selectSheet、goToCell、search、getPosition、restorePosition、zoom、setOptions、cancel、destroy | 固定历史类型调用与候选 SDK 的模拟消息通道回归 |
| 配置和结果类型 | PreviewSource、ViewerOptions、DisplayOptions、OpenOptions、PreviewLimits、WatermarkOptions、PreviewResult、PreviewFormat、ReadingPosition、SearchResult、PreviewError、ViewerEvents | 输入可接受性、结果赋值与代表性判别联合用法 |
| React 和 Vue | open-doc-preview/react、open-doc-preview/vue 的 DocPreview、DocPreviewProps、DocPreviewHandle，挂载前 viewer 可为空 | 复用现有两个消费者类型用例，固定历史属性、事件和 handle 调用 |
| 诊断和本地数据 | 已文档化的诊断、缓存、历史查询和清理接口及 cache 配置 | 本次历史用例未覆盖这些增量方法，沿用浏览器及 SDK 集成回归，最终冻结时复核 |
| 样式和静态目录 | open-doc-preview/style.css、open-doc-preview/web/*，完整部署 web 目录 | 仅检查导出项存在，资源与打包清单由既有 pack 和生产部署检查负责 |
| iframe 与原生消息 | 协议 1、ready 握手、唯一 requestId、type:result 回执、事件 detail、error 的 code/name/message | SDK 发消息、回执关联和来源过滤。预览页收消息、原生序列化和真实跨域另验 |
| 部署命令与配置 | odp-deploy、config.json、来源白名单、保留配置与完整目录升级约定 | 本次仅确认 bin 声明存在，执行行为沿用既有部署及消费者集成测试 |

web/* 的分发入口服务于整目录静态部署。分包哈希名、内部解析模块名、DOM 结构、CSS 内部类、存储实现、调试变量和性能计时节点不作为宿主调用接口。宿主应使用公开 SDK、组件和协议，按同一构建更新预览资源。五个 @open-doc-preview/* 工作区当前标为 private，其内部模块和源码路径需要单独决定发布范围，本次不为这些路径建立 1.0 兼容承诺。

稳定行为包括以下约定，完整浏览器回归仍需核实它们在实际预览页上的表现。

- createViewer 同步返回实例，模块可在无 DOM 环境导入。调用创建方法需要浏览器。ready 表示可接收命令，其他异步方法等待就绪。
- open 支持既有文件、Blob、字节、字符串和 URL 输入。SDK 的相对 URL 以宿主页为基准，直接协议的相对 URL 以预览页为基准。字节视图只传递所选区间，保留宿主缓冲区所有权。
- 页码、可见工作表序号和查找序号从 1 开始。先按 format 或 pages/sheets 是否存在区分结果，保留 warnings。连续正文没有页数，表格返回 sheets，分页结果返回 pages。
- setOptions 使用局部更新，顶层显式 undefined 恢复部署默认值。cache 按子字段合并，limits 和 watermark 整体替换。JSON 消息无法表达 undefined，原生宿主应按协议使用显式配置。
- 新打开取代未完成的打开。取消或失败保留上次成功的正文。destroy 同步且可重复调用，移除 iframe 并以 ABORTED 拒绝未完成请求。取消、失败保留正文及解析资源释放需要浏览器用例补验。
- 宿主按 error.code 分支处理错误，允许增加提示信息。错误 message 的自然语言内容不保证逐字稳定。既有错误码语义和协议错误结构需要保留。
- 默认在浏览器中解析文件，持久化和诊断上报按现有配置显式开启。私有文件权限由宿主与文件服务控制。文档版本变化时更换 documentId，账号切换时隔离缓存空间、凭据和文件来源。

面向正式稳定版本采用语义化版本约定。已有合法调用、公开导出、已承诺结果字段和协议行为的兼容性变化应在版本说明中列出，并配套迁移示例。移除或重命名导出、收窄合法输入、增加必填参数、改变单位或索引、改变事件及错误语义、失效已有位置或配置都需要明确的破坏性变更安排。兼容新增可选配置时继续接受旧配置。弃用先保留调用及说明，当前 engineWaitMs 的兼容接受与忽略行为也应保留到明确的移除版本。

给 PreviewFormat、PreviewResult 或 ReadingPosition 增加联合分支可能使旧 TypeScript 穷举失败。本检查将此类变化报告为需要评审的兼容差异。正式 1.x 若承诺源代码兼容，应保留原结果域或安排主版本迁移，并在冻结时明确扩展方式。不能仅因运行时增加了格式就忽略类型差异。

迁移可先在旧版上把“剩余分支都按页处理”的代码改为能力判断，再编译同一份调用代码。

~~~ts
viewer.on('loaded', result => {
  if (result.pages !== undefined) {
    console.log(result.pages)
  } else if (result.sheets !== undefined) {
    console.log(result.sheets)
  } else {
    console.log(result.format, result.warnings)
  }
})
~~~

升级前保留原包、部署配置和宿主构建。旧 allowedFormats 白名单继续按原范围生效，启用新格式需显式评审。SDK、宿主、预览页和静态依赖按同批构建部署，回退时一并恢复。新增 SDK 方法调用前需要同步升级预览页。持久化数据格式发生变化时应记录旧数据处理方式、空间隔离和清理或导出步骤，另验降级路径。真实私有文件的授权、CORS 和退出清理应由接入方在授权测试环境复核。

[api-compat.mjs](../../tests/release/api-compat.mjs)使用已安装的 TypeScript，在内存中编译[现有三组消费者](../../examples/javascript/consumer.ts)和[固定历史用例](../../tests/release/historical.ts)，不生成文件，也不自动构建或下载依赖。需要 Node.js 22.18 及以上的 22.x、本地项目依赖和候选 dist。读取 tgz 基线时还需要系统 tar。以下命令在已经构建的独立临时副本中运行。

~~~sh
node tests/release/api-compat.mjs
node --test tests/release/*.test.mjs
node tests/release/api-compat.mjs --baseline /absolute/baseline/open-doc-preview-0.1.0.tgz
ODP_BASELINE=/absolute/baseline/sdk/index.d.ts node tests/release/api-compat.mjs
~~~

--baseline 优先于 ODP_BASELINE。基线可为本地 npm tgz、含 package.json 与 sdk/index.d.ts 的包目录，或独立 SDK 根 .d.ts。包名需要为 open-doc-preview，根 types 导出布局需要为 ./sdk/index.d.ts。不支持的布局会明确失败，可另外提供已有的自包含根声明。独立声明不可引用其他文件、扩充全局类型或使用跳过检查的指令，且必须保留基本 SDK 导出。

基线读取只使用本地文件和 tar 的标准输出，仅取 package/package.json 与 package/sdk/index.d.ts 两个固定成员。每个成员上限 1 MiB，单次 tar 调用上限 15 秒。检查器不安装基线，不导入基线 JavaScript，不运行其生命周期、消费者、构建或测试脚本。候选运行时回归只导入本项目构建后的 SDK。旧包真实运行的升级测试应使用已审查的留存包和独立环境，见[既有接入验收](../../CONTRIBUTING.md#接入与打包验收)。

SDK 声明对照按下表处理当前支持的根声明结构。它记录根声明 SHA-256，未对整个压缩包做身份认证。留存包的完整 integrity 仍由既有打包材料记录。

| 项目 | 对照方向 |
| --- | --- |
| 基线导出、接口属性、Viewer 方法和 ViewerEvents 事件 | 候选保留原名和类型类别，可选接口字段也核对存在性 |
| PreviewSource、ViewerOptions、DisplayOptions、OpenOptions、PreviewLimits、WatermarkOptions、CacheOptions、CacheTarget、DiagnosticLevel | 旧输入能赋给候选输入 |
| PreviewFormat 和 ReadingPosition | 同时核对旧输入可接受性与新值对旧类型的可赋值性 |
| 其他根结果类型和既有事件载荷 | 候选值能赋给旧值 |
| Viewer 与普通函数的参数 | 补查首个非泛型调用签名，捕获方法参数双向赋值可能放过的收窄及必填变化 |
| displayOptionKeys | 保留旧字段，允许扩展，不固定数组位置 |

未指定基线时，成功退出同时打印“未对照”，表示代表性历史调用与当前消费者通过。显式指定的基线缺失、格式不支持、编译失败或发现类型差异时，退出码为 1，不降级为无基线成功。同声明自对照会明确打印“同声明”，只用于核对检查器流程。

此对照覆盖自包含 SDK 根声明。基线 React/Vue 声明、包解析的真实安装、框架版本矩阵、复杂重载和泛型的全部调用空间、深层 any 或只读性变化、void 函数结构赋值的特殊规则均需要人工和消费者补验。TypeScript 可赋值性也不能证明行为、资源占用或渲染一致。新增公共类型时需复核输入和输出的用途，并更新方向清单。

| 回归文件 | 已固定的代表性范围 | 保留的边界 |
| --- | --- | --- |
| historical.ts | 4bb8c35 已存在的 JS 调用、15 个旧格式键、结果判断、基础事件、位置恢复、配置、水印、React/Vue 属性和可空 handle | 与现有消费者分开维护，不自动把新方法加入历史范围 |
| examples 中的 consumer、consumer-react、consumer-vue | 当前公开入口、上下文类型推断、非法参数拒绝、组件引用和工具栏类型 | 随示例更新，仅覆盖本次安装的框架类型版本 |
| contracts.test.mjs | 无 DOM 导入、协议 1 握手、来源校验、回执关联、URL、字节区间、导航、查找、配置、续读、错误、退订和销毁 | 使用最小 DOM 与消息通道，未启动浏览器或解析文档 |
| api-compat.test.mjs | 声明变更反例、本地三种基线读取、无效基线失败、基线脚本不执行 | 最小声明夹具用于验证检查器，不作为历史版本证据 |

固定历史类型用例已在独立临时目录使用提交 4bb8c35 的 SDK、React、Vue 生成声明编译通过。该提交完整预览构建因当前依赖中缺少旧版 pdfjs-dist 未完成，未获得该提交的可运行旧包。因此本轮只报告历史声明对照与候选契约回归。实际包升级、真实样本、真机、部署及回退状态见[发布验收记录](release-checklist.md)。
