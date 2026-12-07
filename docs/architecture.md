# 架构说明

> 对应需求：[总体架构](./spec-v1.6.md#2-总体架构)、[账号、角色与权限](./spec-v1.6.md#3-账号角色与权限)、[核心业务流程与状态机](./spec-v1.6.md#4-核心业务流程与状态机)、[非功能设计](./spec-v1.6.md#9-非功能设计)。

## 1. 总览

供应商微平台是前后端分离的 monorepo：

| 子项目 | 技术 | 职责 | 端口 |
| --- | --- | --- | --- |
| `supplier-microplatform-nextjs` | Next.js 16 App Router + React 19 + HeroUI v3 + Tailwind 4 | 内部端与供应商端全部页面、同源代理 | 3100 |
| `supplier-microplatform-nestjs` | NestJS 12（ESM）+ Prisma 7 + Better Auth 1.7 | REST API、鉴权、业务规则、邮件、文件 | 8100 |
| PostgreSQL 16 | Docker Compose | 业务数据与会话 | 5433 |
| Mailpit | Docker Compose | 本地邮件收件箱 | 1025 / 8025 |

```mermaid
flowchart LR
    IU["内部用户"] --> FE["Next.js 前端 :3100"]
    SU["供应商"] --> FE
    FE -- "/api/* rewrite" --> BE["NestJS API :8100"]
    BE --> AUTH["Better Auth<br/>internal / supplier"]
    BE --> DB[("PostgreSQL :5433")]
    BE --> FS[("storage/uploads")]
    BE --> MAIL["SMTP（Mailpit/生产）"]
```

## 2. 请求链路

1. 浏览器只访问 `http://localhost:3100`。
2. `next.config.ts` 将 `/api/:path*` 重写到 `API_PROXY_TARGET`（默认 `http://localhost:8100/api/:path*`）。
3. 浏览器与 Nest 同源，Better Auth 的 HttpOnly Cookie 直接生效，无需开发期 CORS。
4. 页面壳与布局使用 Server Component；登录态数据由 Client Component + TanStack Query 通过 `lib/api-client.ts` 获取。
5. 所有业务接口默认要求会话。公开接口仅登录、找回密码、重置密码；`/api/health` 用于健康检查。

## 3. 后端模块与目录

```
src/
├── main.ts                     # /api 前缀、注册封禁、认证限流、Better Auth 挂载、异常过滤器
├── app.module.ts
├── config/                     # Zod 环境变量校验
├── common/
│   ├── audit/                  # 审计日志服务
│   ├── decorators/             # @CurrentUser()、@Roles()
│   ├── errors/                 # AppException、错误码
│   ├── filters/                # 统一异常响应
│   ├── guards/                 # 内部/供应商/任意会话守卫、角色守卫
│   ├── interceptors/           # 成功响应包络
│   └── utils/                  # 分页、每日编号、时间
├── auth/                       # Better Auth 双实例、账号服务
├── mail/                       # MailService、模板、MailLog
├── storage/                    # 本地存储、签名下载
├── prisma/                     # PrismaService
├── modules/
│   ├── admin/                  # 用户、审计、邮件日志、系统设置
│   ├── dashboard/              # 内部/供应商工作台
│   ├── suppliers/              # 供应商、账号、可见范围、评级
│   ├── projects/
│   ├── inquiries/              # 含定时关闭任务
│   ├── quotes/                 # 报价、对比、Excel 导出
│   ├── orders/                 # 订单、合同、验收单、发票
│   └── settings/
├── me.controller.ts            # /api/me
├── supplier-me.controller.ts   # /api/supplier/me
└── health.controller.ts
```

约定：

- ESM：相对导入必须带 `.js`；使用 `import.meta.dirname`。
- 参数校验：Zod Schema + `StandardSchemaValidationPipe`（`@Body({ schema })`）。
- 控制器只做解析与权限编排，跨表写操作在 Service 内使用 `prisma.$transaction`。
- 业务错误统一抛 `AppException` + 错误码；全局过滤器转换为 `{ success:false, error, requestId }`。
- 成功响应由拦截器包装为 `{ success:true, data, meta? }`。

## 4. 认证与权限

### 4.1 双实例

- 内部：`/api/auth/internal/*`，表 `internal_user` / `internal_session`。
- 供应商：`/api/auth/supplier/*`，表 `supplier_user` / `supplier_session`。
- 两套账号、会话完全隔离；同一邮箱可同时存在于两套体系（ADR-001）。
- 登录标识：用户名或邮箱 + 密码（`emailAndPassword` + `username` 插件）。

### 4.2 会话防护

- 两端会话统一 8 小时有效、1 小时滑动更新；修改密码等敏感操作要求 15 分钟新鲜会话。前端 `get-session` 使用 `compact` 签名缓存 60 秒，生产显式启用 Secure Cookie。
- `SessionResolverService` 统一调用 Better Auth `getSession` 并投影必要账号字段；`InternalAuthGuard` / `SupplierAuthGuard` / `AnyAuthGuard` 只注入解析结果。
- 业务守卫通过 `disableCookieCache` 读取数据库会话，并实时校验账号 `isActive` 与 `deletedAt`，确保停用、重置密码与登出立即生效；停用账号在建立会话阶段也被拒绝（`databaseHooks.session.create.before`）。
- 供应商会话额外实时校验所属企业 `status=ACTIVE`。停用企业在同一事务内删除全部会话，不批量改变账号自身的 `isActive`；重新启用企业后原有可用账号可重新登录，但旧会话不恢复。
- `mustChangePassword=true` 时，除改密接口外返回 403 `PASSWORD_CHANGE_REQUIRED`；改密撤销其他会话，前端清空查询缓存并刷新会话。
- 前端会话失配：内部会话访问 `/supplier/*`、供应商会话访问内部路由均跳转 `/forbidden`。

### 4.3 权限规则

| 操作 | ADMIN | 创建者 MEMBER | 其他 MEMBER | 供应商 |
| --- | --- | --- | --- | --- |
| 内部用户管理 | ✅ | ❌ | ❌ | ❌ |
| 创建供应商/账号 | ✅ | ✅ | ✅ | ❌ |
| 编辑供应商、可见范围、账号 | ✅ | 自己创建的 | ❌ | ❌ |
| 查看项目 | ✅ | ✅ | ✅（共享） | ❌ |
| 编辑/归档项目、询价、选标 | ✅ | 自己创建的 | ❌ | ❌ |
| 标记订单完成、回传合同、签署验收单 | ✅ | 所属项目创建者 | ❌ | ❌ |
| 内部查看订单 | ✅ | ✅ | ✅ | ❌ |
| 供应商查看询价/报价/订单 | — | — | — | 仅自己企业且被邀请的数据 |

供应商可见范围：`ALL` 或 `SPECIFIED`（`supplier_visibility_user`）；创建者与管理员始终可见。

### 4.4 登录安全

- 公开注册已禁用：`/api/auth/*/sign-up*` 返回 404。
- 两套 Better Auth 实例按 `IP + 路径` 使用数据库限流：登录、找回、重置与改密 60 秒内最多 10 次，其他认证请求最多 30 次；计数存于共享 `rate_limit` 表，重启与多实例后仍生效。
- `TRUST_PROXY` 配置受信代理层数（默认 1，0 表示不信任），Better Auth 从 `x-forwarded-for` / `x-real-ip` 解析客户端地址。
- 测试发信接口 `/api/admin/mail/test` 通过 Nest Throttler 按 IP 限流（60 秒内最多 5 次），超限返回 429。
- 新密码长度为 12～256 个字符；新账号使用 `crypto.randomInt` 生成的 16 位一次性初始密码，首次登录强制改密。存量密码不强制升级。
- 重置令牌 30 分钟有效且单次使用；管理员触发重置立即撤销目标账号会话，完成重置撤销全部会话并写审计。改密成功清除 `mustChangePassword` 并撤销其他会话。
- 登录成功/失败与主动登出写入 `audit_log`；失败日志只记录截断后的尝试用户名/邮箱、认证端、状态码、IP 与 User-Agent，不记录密码、Cookie 或令牌。

## 5. 状态机

```mermaid
stateDiagram-v2
    [*] --> DRAFT
    DRAFT --> OPEN: 发送询价
    OPEN --> CLOSED: 手动关闭/到期自动关闭
    CLOSED --> OPEN: 重新开放（设置新截止）
    OPEN --> CANCELLED: 作废
    CLOSED --> AWARDED: 选标（同事务生成订单+合同）
    AWARDED --> [*]
```

| 实体 | 状态 |
| --- | --- |
| 项目 | `ACTIVE` / `ARCHIVED`（归档后只读） |
| 询价项 | `DRAFT` → `OPEN` → `CLOSED` → `AWARDED`，可 `CANCELLED`；`CLOSED` 可重新开放 |
| 订单 | `PENDING_CONTRACT` → `IN_PROGRESS` → `COMPLETED`，可 `CANCELLED` |
| 合同 | `PENDING_SUBMISSION` → `SUBMITTED` → `RETURNED` → `COMPLETED`（线下签署完成可选） |
| 验收单 | `UPLOADED` → `SIGNED`（可选，不阻塞订单完成） |
| 发票 | 仅记录，无审核状态（ADR-007） |

关键不变式：

- 一个询价项最多一个订单（`order.inquiryId` 唯一）；选标在事务内完成订单与合同创建。
- 报价仅在 `OPEN` 且未过截止时可提交/修改；每次修改版本号递增。
- 订单完成后，服务端拒绝新的合同/验收单/发票提交；已上传的验收单仍可签署。

## 6. 文件与下载

- `StorageService` 抽象，本地实现写入 `STORAGE_DIR`。
- 上传先创建 `TEMP` 附件；提交业务时绑定 `scope`（PROJECT/INQUIRY/QUOTE/CONTRACT/ORDER/INVOICE/SUPPLIER）与 `scopeId`。
- 下载必须 `POST /api/files/:id/access-token` 获取 5 分钟签名 URL，再 `GET /api/files/:id/download?expires&signature`；签名由 `FILE_SIGNING_SECRET` 生成，校验会话与数据权限。
- `TEMP` 仅上传者本人可读；内部用户可读已绑定附件；供应商对询价附件按受邀关系读取，对合同、订单验收、发票附件按关联订单的企业归属读取，与上传者类型无关。其他供应商附件仅同企业可读（ADR-015）。
- 上传校验扩展名、MIME 与 PDF/ZIP/OLE2 等文件头；落盘后数据库记录创建失败会补偿删除文件。报价、询价、合同、验收与发票的附件绑定限定 `TEMP` 和上传者，并与业务写入处于同一事务。
- 下载响应包含 `nosniff`、`Cache-Control: private, no-store` 与 CSP `sandbox`；签名绑定附件、过期时间、接收用户和下载用途。
- 单文件上限 `MAX_UPLOAD_MB`（默认 20MB），超限 413。

## 7. 邮件

- `MailService` 基于 Nodemailer，模板集中在 `src/mail/mail-templates.ts`。业务请求只持久化 `mail_log(PENDING)` 和模板参数/附件 ID，随后由进程内任务异步投递，不等待 SMTP 结果。
- SMTP 启用连接池，并设置 10 秒连接/握手超时和 30 秒套接字超时。临时失败按指数退避自动重试，最多 5 次；管理员可从邮件日志页人工重试。
- `PROCESSING + lockedAt` 是投递租约；服务启动及每 30 秒扫描到期任务和超过 2 分钟的异常租约。投递时按模板参数重新渲染，并按附件 ID 重新解析当前存储路径。
- 询价邀请的 `mailStatus` 表示任务入队、已投递或最终失败；`sent` 统计表示成功入队的供应商数，不代表 SMTP 已实际送达。
- 本地默认投递到 Mailpit；生产通过 `MAIL_*` 环境变量切换真实 SMTP。进程内异步不等于持久队列，多实例通过数据库租约避免并发投递；SMTP 成功后若状态提交前崩溃，恢复时仍可能重投，不承诺“恰好一次”。

## 8. 审计与运维

- `audit_log` 记录关键操作：选标、合同回传/签署完成、订单完成/取消、账号创建/停用/重置、设置修改等。
- 管理员可在 `/admin/settings` 的「审计日志」标签页查询（接口 `GET /api/admin/audit-logs`）。
- 询价到期、附件/审计清理与孤儿数据检查由 `@nestjs/schedule` 调度；PostgreSQL advisory lock 保证同一任务仅一个实例执行，任务记录耗时与处理量。
- 到期询价使用条件更新和 `createMany` 批量审计；临时附件按 500 条稳定排序分批清理，文件删除并发限制为 8。超过 24 小时的临时附件与超过 180 天的审计日志由每日任务清理。
- `daily_sequence(prefix,day,value)` 统一生成 `INQ` / `ORD` / `SUP` 编号，不再扫描业务表探测；`orderNo` 与 `inquiryId/quoteId` 唯一冲突分别映射。
- 每日只读检查订单与附件的孤儿关系并告警，不自动删除；也可运行 `cd supplier-microplatform-nestjs && pnpm exec tsx scripts/check-orphans.ts` 主动检查。
- 金额使用 `Decimal(16,2)`，接口以字符串返回；时间统一 ISO 8601，展示时区 `Asia/Shanghai`。
- Next.js 与 NestJS 统一设置 CSP、禁止嵌入、Referrer-Policy、Permissions-Policy 与 `nosniff`；仅生产 HTTPS 响应设置 HSTS，前端通过可信反向代理的 `x-forwarded-proto: https` 判定，生产 HTTP 不返回 HSTS。
- 请求 ID 同时写入响应头与错误包络。结构化请求日志记录 method/path/status/duration/actor/requestId；慢请求、慢查询与 5xx 带完整上下文，4xx 不输出堆栈。
- `/api/health` 检查数据库、存储目录可写性与 SMTP 配置完整性；SMTP 探活不建立外部连接，避免健康检查被邮件服务阻塞。
- GitHub Actions 后端任务启动 PostgreSQL 16 与 Mailpit，应用迁移后运行 lint、单测、数据库 E2E、构建和孤儿检查；前端任务运行 lint、Vitest 与生产构建。后端 `pnpm test` 默认包含 E2E，无需数据库时可单独运行 `pnpm test:unit`（环境变量仍需满足 schema 校验）。
