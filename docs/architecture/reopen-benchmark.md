# 文档重开与原件缓存基准

先安装 Chrome 和项目依赖，在仓库根目录运行以下命令。默认三轮，每轮新建浏览器上下文，在同一 SDK 实例里依次操作两个本地文件。只使用合成样本，临时文件在退出时删除。

```sh
pnpm run bench:reopen
ODP_RUNS=3 pnpm run bench:reopen --large
```

已有构建可以直接运行 `node tests/benchmark/reopen-bench.mjs`。`ODP_RUNS` 接受正奇数，`BROWSER_CHANNEL` 默认为 `chrome`。每轮结果和逐列中位数写入 `target/reopen.json`，加 `--large` 时写入 `target/reopen-large.json`。

## 场景

默认分别用 10 万字纯文本 DOCX、5 万行共 15 万格的 CSV 作为文件 A，用带 48 张图片的 DOCX 作为文件 B。脚本开启原件缓存并将份数上限设为 2。`--large` 加测 100 MiB 图文 PDF 和 100 MiB PPTX，两份原件刚好达到 200 MiB 容量上限。这里的双文件操作是切换阅读，双栏版本对比另测。

| 行名 | 操作 |
| --- | --- |
| first | 用磁盘 File 首次打开 A，计入按需加载模块的时间 |
| immediate | 保持 A 可见，按缓存记录的 key 重开 A |
| fill | 打开 B，填满两份缓存 |
| fromFull | 从缓存切回 A |
| switchBack | 再次用磁盘 File 打开 B |
| afterClear | 清空全部缓存，核对旧 key 返回 CACHE_MISS，再用磁盘 File 打开 A |
| sameAfterClear | 保持 A 可见，重复清空、核对旧 key 与打开 A |

每次核对回执、版本标识、缓存条数和字节数。比较 `immediate` 与 `sameAfterClear` 可避开首次加载模块的差异。每次计时前后均主动回收垃圾，切到 B 后可能回收 A 的弱引用，`fromFull` 更接近需要重新解析的情形。

## 指标

- `sdkMs` 从调用到 SDK 返回，含消息通信及缓存重开前取原件的时间。`catalogMs` 从同一起点到后续目录查询返回，计入排队等待原件写入。两者都不代表首屏可见时间。
- `readMs` 包含读取字节和等待模块。`parseMs` 从读取完成到解析完成，含版本核对、让出主线程和解压。`layoutMs`、`decodeMs`、`paintMs` 依次统计后续阶段。`pipelineMs` 是这五段的总耗时。阶段取自预览页 debug 诊断的累计毫秒数，取整后可能为零。缓存重开先从 IndexedDB 取出原件，再开始这五段计时。
- `heapPeakMiB` 每 4 ms、收到日志时及回执后采样主线程 JS 堆，到目录返回后两帧为止。`heapDeltaMiB` 为峰值比开始时的增量，`keptMiB` 为主动回收后的堆大小。采样可能错过短暂峰值，不覆盖全部位图、GPU、浏览器进程和磁盘开销。`fileBytes` 统计原件容量。

## 本地对照

2026-12-31，Apple M4、Darwin 25.5.0、Chrome 159.0.8154.113、Node 22.23.1，1280 × 800、DPR 1。以下为三轮中位数，单位为 ms。在同一份本地构建副本中只替换文档打开和解析复用两个模块，比较连续重开表现。

| 样本 | 复用前 immediate | 复用后 immediate | 复用后 fromFull | 复用后 sameAfterClear |
| --- | ---: | ---: | ---: | ---: |
| 10 万字 DOCX | 58.9 | 8.0 | 60.6 | 55.6 |
| 15 万格 CSV | 82.3 | 3.6 | 78.3 | 79.2 |

同机在引入解析复用前另测 200 MiB 满载。切回 100 MiB PDF 的 SDK 耗时为 568.8 ms，主线程 JS 堆采样峰值为 471.83 MiB，主动回收后为 104.24 MiB。该结果仅用于桌面回归对照，移动端需要在真机上测量进程峰值。
