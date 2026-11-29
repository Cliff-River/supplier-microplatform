# 前端包体基线与 Providers 优化

> 日期：2026-11-29。关联需求：FE-05。
> 工具：Next.js 16.4.6 内置 `next analyze`，同一工作区、同一版本的前后快照对比。

## 1. 测量方法

前后快照名称：

- 改造前：`frontend-audit-before-20261129`
- 改造后：`frontend-audit-after-20261129`

导出命令：

```bash
cd supplier-microplatform-nextjs
pnpm exec next analyze export --snapshot frontend-audit-before-20261129 | gzip > /tmp/supplier-frontend-before-20261129.jsonl.gz
pnpm exec next analyze export --snapshot frontend-audit-after-20261129 | gzip > /tmp/supplier-frontend-after-20261129.jsonl.gz
```

统计 `/login` 路由导出记录中 `coverage=exact` 或 `not_a_chunk` 的 `.js` 客户端 chunk；对 chunk 内的 `part.size` 与 `part.compressed_size` 分别求和。**不包含 CSS、字体与图标，也不等于浏览器完整网络传输量。**

## 2. 结果

| 指标 | 改造前 | 改造后 | 差值 |
| --- | ---: | ---: | ---: |
| 客户端 JS chunk 数 | 12 | 11 | -1 |
| JS 模块原始体量合计 | 839,555 B | 816,790 B | -22,765 B（-2.71%） |
| 分析器 `compressed_size` 合计 | 325,541 B | 317,243 B | -8,298 B（-2.55%） |
| 包含 Providers / TanStack Query | 是 | 否 | 已移除 |

内部端与供应商 portal 仍挂载 Providers；登录、找回、重置密码与强制改密等认证路由不再下载 React Query。

## 3. 结论与边界

- 根布局只保留字体、全局样式与 metadata；`QueryClientProvider` 下移到 `(internal)` 和 `supplier/(portal)` 两个业务布局。
- 本次只根据基线调整 Providers 作用域，未裁剪字体、未新增依赖，也未把不同构建口径的数据混作收益。
- 分析快照位于本地 `.next/diagnostics/analyze/history/`，导出的完整 JSONL 为临时证据；本文保存可复现命令与最终数值，作为仓库内长期基线。
- 生产构建已通过 35 个页面。运行时浏览器瀑布与真实网络传输量未测量，不能据此推断完整首屏耗时改善比例。
