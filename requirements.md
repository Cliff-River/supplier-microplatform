# 供应商微平台 · 代码改进需求

> 本文是 `requirements.md` 的当前版本，也是需求与验收的单一事实来源。
> 本轮内容：基于新配置的 Agent Skills，对现有前后端实现做静态审计并实施改进（不追求代码行数减少）。
> 审计日期：2026-11-28；代码基线：`supplier-microplatform-nestjs`（NestJS 12 / Prisma 7.10 / Better Auth 1.7.9）、`supplier-microplatform-nextjs`（Next.js 16.4.6 / React 19.3 / HeroUI 3.2.7 / Tailwind 4.3）。

---

## 1. 背景与目标

平台已完成「供应商档案 → 询价 → 报价 → 选标 → 订单 → 合同 → 验收 → 发票」主链路，现有实现整体可用，文档与代码基本一致。本轮不做功能扩张，目标是用已安装的 Skills 校准以下方面：

1. **安全与认证**：限流、会话、Cookie、密码策略、账号停用级联。
2. **业务正确性**：金额完整性、并发提交、编号生成、聚合一致性。
3. **文件与邮件**：附件权限矩阵、绑定事务、SMTP 阻塞。
4. **前端体验**：数据获取去重、上传并行、URL 状态、可访问性与焦点管理。
5. **工程可维护性**：异常映射、安全响应头、可观测性、测试与文档同步。

**非目标**：减少代码行数、重写架构、引入新框架、改变已确认的业务状态机语义。

---

## 2. 审计方法与 Skills 依据

### 2.1 审计方式

- 以只读方式通读后端 `src/**`（约 9.8k 行）与前端 `app|components|lib`（约 10.8k 行）、Prisma Schema、`docs/` 文档。
- 逐项对照 Skills 中的规则，先判断“是否违反规则”，再判断“是否影响正确性/安全/体验”，最后给出可验收的改法。
- 只记录有代码证据的问题；不确定的项放入“待确认问题”，不直接下结论。

### 2.2 Skills 与用途

| Skill | 覆盖范围 | 本轮用途 |
| --- | --- | --- |
| `better-auth-security-best-practices` | 密钥、限流、CSRF、可信来源、会话、Cookie、IP、审计 | 审查双实例认证配置与限流实现 |
| `better-auth-best-practices` | Better Auth 配置与 API 用法 | 账号创建、会话读取、配置项校准 |
| `email-and-password-best-practices` | 密码策略、找回、哈希、令牌 | 审查初始密码、重置与强制改密 |
| `prisma-client-api` / `prisma-workflow`（项目 Skill） | 事务、查询、迁移、索引 | 审查跨表写入、并发与索引 |
| `vercel-react-best-practices` | 瀑布、包体、客户端取数、重渲染 | 审查 Next.js 客户端数据获取与上传 |
| `web-design-guidelines` | 可访问性、焦点、表单、交互、文案 | 审查内部端与供应商端页面 |
| `next-bundle-optimizer` / `next-dev-loop` | 包体基线与运行验证 | 给出首屏审计步骤（本轮只 audit） |
| `heroui-react` / `heroui-theming` / 项目 `hero-ui-v3` | HeroUI v3 复合组件与主题 | 审查认证表单、Modal、确认框 |
| 项目 `supplier-platform-dev` | 运行命令、状态机、路由、陷阱 | 校准审计上下文与验收命令 |

### 2.3 值得保留的实现

以下做法符合 Skills 预期，后续改动不要回退：

- 内部/供应商双 Better Auth 实例、会话表隔离（ADR-001），公开注册关闭。
- `mustChangePassword` 在服务端守卫强制，前端仅做提示。
- 状态机写操作普遍使用「条件 `updateMany` + count 校验」，天然具备幂等性（如[orders.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/orders/orders.service.ts#L254-L259)、[inquiries.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/inquiries/inquiries.service.ts#L358-L364)）。
- Zod + `StandardSchemaValidationPipe` 统一入参校验；`AppException` + 错误码 + 响应包络。
- 金额使用 `Decimal` 且接口以字符串返回；时间统一 `Asia/Shanghai` 展示。
- 附件下载采用短期签名 URL + 会话 + 数据权限三重校验（[files.controller.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/storage/files.controller.ts#L58-L92)）。
- 健康检查包含数据库探活（[health.controller.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/health.controller.ts#L8-L18)）。

---

## 3. 结论摘要

| 优先级 | 定义 | 数量 | 主题 |
| --- | --- | --- | --- |
| P0 | 安全漏洞或会产生错误业务数据，须优先修 | 5 | 附件越权/不可达、报价金额可篡改、限流与真实 IP、密码策略、重置会话撤销 |
| P1 | 一致性、可靠性、可访问性明显不足 | 20 | 事务边界、编号并发、邮件阻塞、异常映射、安全头、Modal/表单/焦点 |
| P2 | 体验与工程打磨 | 12 | 审计、URL 状态、包体基线、可观测性、Skills 文档校准 |

### 3.1 实施结果（2026-11-29）

| 优先级 | 已完成需求项 | 状态 |
| --- | --- | --- |
| P0 | FILE-01、DATA-01、AUTH-01、PWD-01、PWD-02 | 5 / 5 已实现 |
| P1 | AUTH-02、AUTH-03、AUTH-05、PWD-03、PWD-04、DATA-02、DATA-03、DATA-04、FILE-02、MAIL-01、FE-01、FE-02、FE-03、UI-01、UI-02、UI-03、UI-04、OPS-01、OPS-02、DOC-01 | 20 / 20 已实现 |
| P2 | AUTH-04、DATA-05、DATA-06、DATA-07、FILE-03、MAIL-02、FE-04、FE-05、UI-05、OPS-03、OPS-04、DOC-02 | 12 / 12 已实现 |

实现验收证据：

- 后端：18 个单测文件、193 个用例通过；2 个 E2E 文件、7 个用例通过；lint 与生产构建通过。`pnpm test` 默认同时执行单测和数据库 E2E。
- 前端：5 个测试文件、21 个用例通过；lint、TypeScript 与 35 个页面生产构建通过。
- 数据库：迁移已提交；完整采购主流程覆盖双端登录、强制改密、建项目、询价、报价、选标、订单金额与合同；测试数据自动清理。
- CI：新增 GitHub Actions，后端包含 PostgreSQL/Mailpit、迁移、全部测试、构建与孤儿检查，前端包含 lint、Vitest 与构建。
- 包体：登录路由客户端 JS 模块原始体量减少 22,765 B，压缩口径减少 8,298 B；统计口径与限制见[包体基线](./docs/bundle-analysis.md)。

“已实现”不等同于所有压力/生产验收均已执行。未实际执行的项目集中列在第 6 节，不用单测或构建结果替代真实压测、axe/Lighthouse 或多实例运行结论。

最需要立即处理的两个“隐藏故障”：

1. **供应商无法下载内部回传的合同与签署版验收单**：订单页会渲染这些文件（[supplier orders client.tsx](<file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/app/supplier/(portal)/orders/[orderId]/client.tsx#L273-L295>)），但 `canAccess` 只允许供应商访问“供应商自己上传”的附件（[storage.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/storage/storage.service.ts#L254-L286)），下载会 403。
2. **报价总价可被客户端任意指定**：`submitQuote` 接受客户端 `totalPrice`，选标直接以该值生成订单金额（[quotes.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/quotes/quotes.service.ts#L218-L254)、[inquiries.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/inquiries/inquiries.service.ts#L536-L547)），存在金额完整性风险。

---

## 4. 改进需求

格式说明：每条包含「现状证据 → Skills 依据 → 改进方案 → 验收标准 → 优先级」。文件链接均为仓库内绝对路径。

### 4.1 认证、会话与账号

#### AUTH-01 用 Better Auth 原生限流替换进程内 Map（P0）

- **现状**
  - [main.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/main.ts#L44-L89) 自建 `Map` 对登录/找回/重置做 60 秒 10 次限流，[main.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/main.ts#L100-L134) 另建一套用于邮件测试。
  - Map 永不清理、进程重启归零、多实例不共享；限流 key 使用 `request.ip`。
  - [auth.config.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/auth/auth.config.ts#L16-L21) 同时启用了 Better Auth 自带 `rateLimit`（60 秒 30 次），两层策略重叠且行为不一致。
  - 未设置 Express `trust proxy`，反向代理部署后 `request.ip` 是代理地址，所有用户共享同一限流桶，审计 IP 也失真。
- **Skills 依据**：`better-auth-security-best-practices` → Rate Limiting（`storage: "database"`、`customRules` 按端点）、IP-Based Security（`ipAddressHeaders`、受信代理）。
- **改进方案**
  1. 两个实例统一使用 Better Auth 限流：`rateLimit: { enabled: true, storage: 'database', window: 60, max: 30, customRules: { '<basePath>/sign-in/username': { window: 60, max: 10 }, '<basePath>/request-password-reset': { window: 60, max: 10 }, '<basePath>/reset-password': { window: 60, max: 10 }, '<basePath>/change-password': { window: 60, max: 10 } } }`，`customRules` 的 key 需按实际 `basePath` 前缀核对。
  2. Prisma 增加 Better Auth `rateLimit` 表（`rate_limit`），两实例共享；同时提交迁移。
  3. 删除 `main.ts` 中两套手写 Map；`/api/admin/mail/test` 改用 `@nestjs/throttler` 的 `@Throttle` 声明 5 次/分钟。
  4. 配置 `app.set('trust proxy', 1)`（或由 `TRUST_PROXY` 环境变量控制），并在认证配置中声明 `advanced.ipAddress.ipAddressHeaders`。
- **验收标准**
  - 反向代理后，同一客户端 10 次错误登录返回 429；不同客户端互不影响。
  - 重启后端后限流计数仍生效（数据库存储）。
  - 压测 1 万次认证请求，进程内存无持续增长。
  - 两个实例共享同一计数（本地起两个进程验证）。
- **备注**：数据库限流会新增写入，需在迁移中为 `rate_limit` 建主键并纳入清理策略。

#### AUTH-02 显式配置会话生命周期与 Cookie 缓存（P1）

- **现状**：两个实例均未配置 `session`（[auth.config.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/auth/auth.config.ts#L65-L67)、[auth.config.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/auth/auth.config.ts#L148-L154)），使用默认 7 天有效期；每次业务请求 `getSession` 都会查库；无敏感操作的“新鲜会话”要求。
- **Skills 依据**：`better-auth-security-best-practices` → Session Security（`expiresIn`、`updateAge`、`freshAge`、`cookieCache`）。
- **改进方案**
  1. 明确 `expiresIn`（建议内部 8 小时、供应商 8 小时，需确认）、`updateAge: 3600`、`freshAge: 900`。
  2. 启用 `session.cookieCache: { enabled: true, maxAge: 60, strategy: 'compact' }` 降低每请求查库；守卫仍保留 `isActive/deletedAt` 实时校验作为吊销兜底。
  3. 生产环境显式 `advanced.useSecureCookies: true`，Cookie 前缀维持 `internal` / `supplier`。
  4. 在 `docs/architecture.md` 写明：Cookie 缓存只缓存会话基础信息 60 秒，账号停用/删除仍由守卫逐请求校验，立即生效。
- **验收标准**
  - 无操作超过 `expiresIn` 后会话失效；持续操作会滑动续期。
  - 修改密码/重置密码要求新鲜会话（超过 `freshAge` 需重新认证）。
  - 停用账号后，已有 Cookie 立即被守卫拒绝（不受 Cookie 缓存影响）。

#### AUTH-03 会话解析唯一化，消除三份重复守卫（P1）

- **现状**：[internal-auth.guard.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/common/guards/internal-auth.guard.ts#L28-L71)、[supplier-auth.guard.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/common/guards/supplier-auth.guard.ts#L28-L73)、[any-auth.guard.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/common/guards/any-auth.guard.ts#L31-L105) 各自实现了一遍“解析会话 → 查账号 → 校验停用/改密 → 组装 `authUser`”，且 `findUnique` 未加 `select` 取整行。
- **Skills 依据**：`better-auth-best-practices`（统一 `getSession` 与附加字段）；项目规则“认证规则在服务端强制执行”。
- **改进方案**：抽取 `SessionResolverService.resolve(kind, headers)`，集中处理内部/供应商/交叉会话、`isActive`、`deletedAt`、`mustChangePassword`、字段 `select`；三个守卫只负责调用与注入 `request.authUser`；错误码与提示文案集中维护。
- **验收标准**：用参数化测试覆盖「内部/供应商 × 有效/停用/已删除/必须改密/错端会话」组合；新增账号字段时只需改一处；三个守卫文件不再出现 Prisma 查询。

#### AUTH-04 登录、登出与失败尝试审计（P2）

- **现状**：`audit_log` 只记录业务操作（[audit.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/common/audit/audit.service.ts#L21-L46)），登录成功/失败、登出、会话吊销无记录，安全事件无法追溯。
- **Skills 依据**：`better-auth-security-best-practices` → Database Hooks for Security Auditing。
- **改进方案**：使用 `databaseHooks.session.create.after`、`session.delete.before` 写入审计（账号、IP、UA、结果）；登录失败在 Express 认证中间件按结果记录（绝不记录密码/令牌）；保留 180 天清理策略。
- **验收标准**：每次登录/登出可在管理端审计日志查询；失败记录不含敏感字段；清理任务仍只删 180 天前数据。

#### AUTH-05 供应商停用需级联到账号与会话（P1）

- **现状**：`PATCH /suppliers/:id` 只更新 `supplier.status`（[suppliers.controller.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/suppliers/suppliers.controller.ts#L446-L459)），不会停用其 `supplierUser` 或删除会话；供应商守卫只校验 `supplierUser.isActive`，不校验所属供应商状态。结果是“已停用供应商”的账号仍可登录、查看询价并报价。
- **Skills 依据**：`better-auth-security-best-practices`（账号状态与吊销）；项目规则“停用规则在服务端强制执行”。
- **改进方案**：在 `SessionResolverService` 中，供应商会话额外校验 `supplier.status === 'ACTIVE'`；切换供应商为 `DISABLED` 时在同一事务内删除该供应商全部账号会话（可按产品要求同时置 `isActive=false`），并写审计；重新启用时不自动恢复会话。
- **验收标准**：停用供应商后，其账号立即无法访问供应商接口（401/403），重新登录被拒绝；重新启用后可登录；审计记录停用动作与影响账号数。

---

### 4.2 密码与找回

#### PWD-01 密码策略显式化（P0）

- **现状**：两实例仅设置 `minPasswordLength: 8`（[auth.config.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/auth/auth.config.ts#L30-L39)、[auth.config.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/auth/auth.config.ts#L111-L120)），未设置 `maxPasswordLength`；初始密码生成使用 `%` 取模（[account.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/auth/account.service.ts#L14-L24)），存在轻微分布偏差。
- **Skills 依据**：`email-and-password-best-practices` → Password Requirements（`minPasswordLength` / `maxPasswordLength`）。
- **改进方案**
  1. 显式配置 `minPasswordLength`（建议 10 或 12，见待确认问题）与 `maxPasswordLength: 256`，防止超长输入拖慢 scrypt。
  2. 初始密码改用 `crypto.randomInt` 拒绝采样，长度提升到 16，字符集保持无歧义。
  3. 前端提示长度与后端一致；`change-password` 前端校验同步更新。
- **验收标准**：257 字符密码返回 400；弱密码（少于下限）返回 400；前端提示与服务端一致；初始密码可通过一次性登录并强制改密。

#### PWD-02 重置密码撤销全部会话（P0）

- **现状**：两实例均未设置 `revokeSessionsOnPasswordReset`；管理员触发重置（[users.controller.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/users/users.controller.ts#L204-L224)）后，旧会话仍有效，直到用户真正完成重置。
- **Skills 依据**：`email-and-password-best-practices` → Token Security / Session Revocation。
- **改进方案**
  1. `emailAndPassword.revokeSessionsOnPasswordReset: true`、`resetPasswordTokenExpiresIn: 1800`。
  2. 管理员触发重置时，立即删除目标用户全部会话（或在 Better Auth 提供 revoke API 时调用），强制重新登录。
  3. `onPasswordReset` 写审计，并确保 `mustChangePassword` 被正确清除。
- **验收标准**：管理员触发重置后，目标用户旧 Cookie 立即失效；重置令牌 30 分钟后失效且单次使用；审计记录“触发重置/完成重置”。

#### PWD-03 改密撤销其他会话并补齐强制改密闭环（P1）

- **现状**：前端改密固定传 `revokeOtherSessions: false`（[lib/auth.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/lib/auth.ts#L105-L115)）；`mustChangePassword` 依赖 `account.update.after` 钩子清除（[auth.config.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/auth/auth.config.ts#L89-L100)），缺少“改密前除改密接口外全部 403”的测试。
- **Skills 依据**：`better-auth-security-best-practices`（会话吊销）、`email-and-password-best-practices`（改密流程）。
- **改进方案**：改密传 `revokeOtherSessions: true`；成功后前端清空 Query 缓存并刷新会话；补充守卫测试覆盖 `PASSWORD_CHANGE_REQUIRED` 的放行/拦截矩阵。
- **验收标准**：改密后其他设备会话失效；未改密访问业务接口返回 403 `PASSWORD_CHANGE_REQUIRED`；改密后可正常访问。

#### PWD-04 账号创建的补偿与并发幂等（P1）

- **现状**：[account.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/auth/account.service.ts#L79-L99) 与 [account.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/auth/account.service.ts#L157-L180) 先 `signUpEmail` 再 `update` 角色/供应商绑定；第二步失败会留下角色错误或未绑定 `supplierId` 的半成品账号；重复请求依赖事前查重，存在竞态。
- **Skills 依据**：`better-auth-best-practices`（账号创建 API）、`prisma-client-api`（唯一约束与错误处理）。
- **改进方案**：创建失败时补偿删除已创建的 Better Auth 用户并抛出原始错误；并发依赖数据库唯一约束 + P2002 映射；用户名/邮箱统一 trim + 小写；初始密码只在创建响应中返回一次，不写入日志。
- **验收标准**：模拟第二步失败后数据库无残留用户；并发同邮箱两次请求仅一个成功、另一个 409；响应与邮件中的初始密码一致且只出现一次。

---

### 4.3 数据一致性与业务规则

#### DATA-01 报价金额服务端校验与快照（P0）

- **现状**：`submitQuote` 接受客户端 `unitPrice` / `totalPrice`，仅当 `totalPrice` 缺省时才用 `unitPrice × quantity` 计算（[quotes.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/quotes/quotes.service.ts#L218-L254)）；选标直接用该 `totalPrice` 作为订单金额（[inquiries.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/inquiries/inquiries.service.ts#L536-L547)）。
- **Skills 依据**：项目规则“金额使用 Decimal、接口字符串返回”；`prisma-client-api`（Decimal 精度）；业务不变式“订单金额来自中选报价”。
- **改进方案**：服务端统一按 `quantity × unitPrice` 计算 `totalPrice`（四舍五入到 2 位）；若产品允许含税/折扣，改为校验 `|totalPrice - computed| ≤ 0.01` 并单独记录原因字段；拒绝负单价/负总价；币种白名单；报价写入时快照数量、单位与计算规则版本。
- **验收标准**：篡改 `totalPrice` 的请求返回 400；订单金额恒等于服务端计算值；单测覆盖 0.005 舍入边界与超大金额。

#### DATA-02 报价提交事务化与乐观并发（P1）

- **现状**：读取 `existing` → `update version+1` → 绑定附件，三步分离（[quotes.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/quotes/quotes.service.ts#L222-L261)）。并发提交可能丢失版本递增，或出现“报价已更新但附件未绑定”。
- **Skills 依据**：`prisma-client-api`（interactive transaction、条件更新）；项目规则“跨表写入必须 `$transaction`”。
- **改进方案**：`$transaction` 包裹报价 upsert 与附件绑定（`StorageService.bind` 接受事务客户端）；用 `updateMany({ where: { id, version: expectedVersion } })` 做乐观锁，`count=0` 返回 409；附件绑定要求 `scope='TEMP'` 且上传者一致。
- **验收标准**：20 个并发提交最终 `version` 等于成功次数、无覆盖；附件绑定失败时报价不落库；并发冲突返回明确 409 而非 500。

#### DATA-03 业务编号原子生成（P1）

- **现状**：[codes.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/common/utils/codes.ts#L21-L31) 顺序探测最多 200 次；[suppliers.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/suppliers/suppliers.service.ts#L58-L69) 另实现一套探测 50 次；询价、订单、供应商三处各自生成。并发下会重复，依赖唯一约束兜底，且选标把 `orderNo` 冲突误报为“已选标”（[inquiries.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/inquiries/inquiries.service.ts#L552-L561)）。
- **Skills 依据**：`prisma-client-api`（原子 upsert/increment、P2002 处理）；项目规则“关键唯一性用 `@@unique` 兜底”。
- **改进方案**：新增 `daily_sequence(prefix, day, value)` 表，在 `$transaction` 内 `upsert + increment` 原子取号；或使用 Postgres 序列按日重置；抽出 `CodeService` 统一 `INQ/ORD/SUP` 前缀；对唯一冲突做一次有限重试；`award` 区分 `orderNo` 与 `inquiryId` 的唯一冲突语义。
- **验收标准**：并发创建 50 条询价/订单，编号唯一且连续；单次创建 SQL 次数固定；编号冲突错误码语义准确。

#### DATA-04 供应商评级聚合一致性（P1）

- **现状**：`recalcRating` 先 `aggregate` 再 `update`（[suppliers.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/suppliers/suppliers.service.ts#L71-L86)），并发评分会互相覆盖，导致 `ratingAvg/ratingCount` 漂移。
- **Skills 依据**：`prisma-client-api`（事务、聚合）；项目规则“评级聚合使用 `$transaction`”。
- **改进方案**：评分写入与聚合放在同一事务；聚合时对供应商行加锁（`SELECT ... FOR UPDATE`）或改写成单条原子 `UPDATE ... SET rating_avg = (SELECT ...)`；重复评分依赖唯一键返回 409。
- **验收标准**：并发 10 条评分后 `ratingCount=10`、均值精确；重复评分不重复累计；单测覆盖并发。

#### DATA-05 设置批量更新原子化与 URL 校验（P2）

- **现状**：[settings.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/settings/settings.service.ts#L63-L71) 循环 `upsert`，非事务；`platformUrl` 允许任意字符串（[admin.controller.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/admin/admin.controller.ts#L49-L55)），而该值会进入邮件链接。
- **Skills 依据**：`better-auth-security-best-practices`（可信来源/配置安全）；项目规则“配置变更写审计”。
- **改进方案**：`$transaction` 批量 upsert；URL 仅允许 `http/https`，生产要求 `https`；保存前做基本可达性校验（可选）；审计记录前后值。
- **验收标准**：中途失败全部回滚；`javascript:`/`file:` 等协议被拒绝；邮件中的链接始终来自校验后的值。

#### DATA-06 定时任务多实例与批处理（P2）

- **现状**：询价到期任务每分钟全表扫描并逐条写审计（[inquiries.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/inquiries/inquiries.service.ts#L589-L608)）；附件清理逐条删除（[attachment-cleanup.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/storage/attachment-cleanup.service.ts#L19-L45)）；多实例部署会重复执行。
- **Skills 依据**：NestJS 生态的 `@nestjs/locks` / 调度最佳实践；`prisma-client-api`（批量写入）。
- **改进方案**：使用数据库 advisory lock 或 `@nestjs/locks` 保证单实例执行；审计改 `createMany`；清理按 500 条分批 + 受限并发；为 `attachment(expiresAt)` 补索引。
- **验收标准**：两实例同时运行只产生一份审计；10 万条临时附件清理不超时、内存稳定；删除数量与查询一致。

#### DATA-07 查询投影、索引与无外键完整性（P2）

- **现状**：守卫与部分服务使用 `findUnique` 取整行；Schema 缺少 `order.createdByUserId`、`inquiry.createdByUserId`、`session.expiresAt`、`attachment.expiresAt` 等索引（[schema.prisma](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/prisma/schema.prisma#L132-L146)、[schema.prisma](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/prisma/schema.prisma#L348-L373)、[schema.prisma](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/prisma/schema.prisma#L415-L441)、[schema.prisma](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/prisma/schema.prisma#L510-L526)）；`relationMode="prisma"` 无数据库外键，历史数据可能出现孤儿行。
- **Skills 依据**：`prisma-client-api`（select、索引设计）；`prisma-workflow`（迁移流程）。
- **改进方案**：列表/守卫统一 `select` 必要字段；补充上述索引及 `audit_log(action, createdAt)`、`mail_log(templateKey, createdAt)` 复合索引；新增只读孤儿检查脚本（订单→询价/报价/供应商、附件→业务）纳入每日任务告警，不自动删除。
- **验收标准**：`EXPLAIN` 显示索引命中；本地 1000 条数据下列表 P95 < 200ms；孤儿检查报告为空或可解释。

---

### 4.4 文件与邮件

#### FILE-01 修复供应商附件访问矩阵（P0）

- **现状**：[storage.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/storage/storage.service.ts#L254-L286) 对供应商只允许访问“供应商自己上传”的附件。订单页会展示内部上传的合同回传件（[supplier orders client.tsx](<file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/app/supplier/(portal)/orders/[orderId]/client.tsx#L273-L295>)）与签署版验收单（[supplier orders client.tsx](<file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/app/supplier/(portal)/orders/[orderId]/client.tsx#L381-L389>)），点击下载会 403。
- **Skills 依据**：项目规则“附件访问必须校验数据权限”；`web-design-guidelines`（四态完整，不能出现“看得见点不动”）。
- **改进方案**：访问判定改为“按业务归属”：`CONTRACT` / `ORDER`（验收单）/ `INVOICE` 附件，若对应订单的 `supplierId` 等于当前供应商，则允许读取；`TEMP` 仍仅上传者；内部用户维持“已绑定即可读”；为上传者本人保留短路判断。实现时按 `scope` 关联订单，避免只依赖上传者类型。
- **验收标准**：供应商可下载本企业订单的合同回传件、签署版验收单、发票/请款附件；跨企业仍 403；临时附件跨账号仍 403；补充访问矩阵单测。

#### FILE-02 上传落盘与绑定的事务补偿（P1）

- **现状**：[storage.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/storage/storage.service.ts#L105-L142) 先写磁盘再建附件记录；`bind` 的 `updateMany` 未在 `where` 中限定 `scope='TEMP'`，也不在调用方事务内（[storage.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/storage/storage.service.ts#L218-L252)），并发或后续业务失败会留下已绑定但无业务记录的附件。
- **Skills 依据**：`prisma-client-api`（事务）；项目规则“跨表写入必须 `$transaction`”。
- **改进方案**：附件记录创建失败时删除已写文件；`bind` 增加 `where: { scope: 'TEMP', id: { in } }` 并校验更新数量；报价、合同回传/提交、验收、发票、询价创建把 `bind` 纳入同一事务（`StorageService.bind(..., tx)`）。
- **验收标准**：模拟绑定失败后业务数据不落库且附件仍为 `TEMP`；并发绑定同一附件只有一个成功；磁盘与 `attachment` 表对账无孤儿（可用脚本验证）。

#### FILE-03 下载侧安全细节（P2）

- **现状**：上传只校验扩展名 + 客户端 MIME（[storage.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/storage/storage.service.ts#L31-L82)），不校验文件头；签名 URL 仅绑定 `attachmentId + expires`；下载响应未设置 `Cache-Control`。
- **Skills 依据**：安全最佳实践（内容类型与缓存）；`web-design-guidelines`（媒体/文件可访问性与安全）。
- **改进方案**：优先用内置魔数判断 PDF/ZIP/OLE2（必要时评估 `file-type` 依赖）；下载响应增加 `Cache-Control: private, no-store` 与 `Content-Security-Policy: sandbox`；签名可扩展绑定用户与用途；保持 `nosniff`。
- **验收标准**：伪装成 PDF 的 HTML/SVG 被拒绝；下载响应带 `no-store`；签名被重放或跨用途使用无效。

#### MAIL-01 邮件发送异步化与超时（P1）

- **现状**：业务请求普遍 `await mail.send`（如[quotes.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/quotes/quotes.service.ts#L278-L282)、[inquiries.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/inquiries/inquiries.service.ts#L630-L705) 串行发送）；Nodemailer transporter 未设置连接/握手/套接字超时与连接池（[mail.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/mail/mail.service.ts#L53-L60)）。SMTP 慢会直接拖慢接口。
- **Skills 依据**：`better-auth-security-best-practices`（Background Tasks）；NestJS AGENTS.md 建议评估 `@nestjs/outbox` / `@nestjs/bullmq`；项目规则“发信失败不阻塞业务，但必须写 `mail_log`”。
- **改进方案**：业务事务内只写 `mail_log(PENDING)`，事务提交后异步投递（先评估 `@nestjs/outbox`；不引入队列时用进程内任务 + 指数退避重试）；transporter 增加 `connectionTimeout` / `greetingTimeout` / `socketTimeout` / `pool`；失败重试有上限并保留手动重试。
- **验收标准**：SMTP 不可用时业务接口仍在 1 秒内返回；`mail_log` 最终状态正确；重试次数与失败原因可查询。

#### MAIL-02 邮件模板与重试健壮性（P2）

- **现状**：管理员测试邮件在控制器内拼接 HTML（[admin.controller.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/modules/admin/admin.controller.ts#L263-L281)），违反“模板集中在 `src/mail/`”；`mail_log.payload` 存整段 HTML 与附件的绝对路径（[mail.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/mail/mail.service.ts#L126-L141)），存储目录变更后无法重试；`retry` 抛普通 `Error`（[mail.service.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/mail/mail.service.ts#L178-L182)）。
- **Skills 依据**：项目规则“模板集中、禁止业务代码拼 HTML”；错误处理规范。
- **改进方案**：测试邮件迁入 `mail-templates`；`payload` 存 `templateKey + 参数 + attachmentId`，重试时重新渲染与解析路径；`retry` 使用 `AppException.notFound`；模板变量统一 HTML 转义；限制 payload 大小。
- **验收标准**：重试不依赖旧绝对路径；注入 `<script>` 的变量被转义；`pnpm lint && pnpm test && pnpm build` 通过。

---

### 4.5 前端数据获取与性能

#### FE-01 API 客户端类型与错误处理（P1）

- **现状**：[api-client.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/lib/api-client.ts#L33-L71) 用 `as T` 在“带 meta 的列表”和“单体”之间强转，`meta` 丢失类型；无超时/取消；401/403 由各页面自行处理。
- **Skills 依据**：`vercel-react-best-practices`（客户端取数一致性）；`web-design-guidelines`（四态完整）。
- **改进方案**：拆为 `apiFetch<T>` 与 `apiList<T>`（返回 `{ items, meta }`）；定义 `Envelope`/`ApiError` 判别联合；支持 `signal` 与默认 15 秒超时；401 / `PASSWORD_CHANGE_REQUIRED` 在 shell 层统一跳转，lib 保持无 UI 依赖；保留 `error.code` 供页面分支。
- **验收标准**：类型检查禁止把列表当单体使用；超时给出可读错误；未授权行为统一；页面无需重复 catch 401。

#### FE-02 QueryClient 策略与会话去重（P1）

- **现状**：[providers.tsx](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/app/providers.tsx#L6-L22) 全局 `retry: 1`（4xx 也重试）、`staleTime: 15s`；两个 shell 各自 `useQuery` 会话（[internal-shell.tsx](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/components/layout/internal-shell.tsx#L100-L114)、[supplier-shell.tsx](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/components/layout/supplier-shell.tsx#L73-L87)）；登录后再 `getSession` 一次（[login-form.tsx](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/components/auth/login-form.tsx#L36-L46)）。
- **Skills 依据**：`vercel-react-best-practices` → 消除 waterfalls、客户端取数去重。
- **改进方案**：`retry: (count, error) => error.status >= 500 && count < 2`；`gcTime: 5min`；抽 `useSession(kind)`（`staleTime: 60s`，登出清缓存）；登录成功复用 `signIn` 返回值或只保留一次 `getSession`。
- **验收标准**：4xx 不重试；页面导航不重复请求会话；登录流程减少一次网络往返。

#### FE-03 附件上传并行与独立状态（P1）

- **现状**：[attachments.tsx](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/components/attachments/attachments.tsx#L36-L61) 串行 `for + await`，多文件时耗时线性叠加；一个失败会中断整批；隐藏的 file input 没有可访问名称。
- **Skills 依据**：`vercel-react-best-practices` → `async-parallel`；`web-design-guidelines`（表单控件需 label）。
- **改进方案**：并发上传（限制 3 个）并使用 `allSettled` 汇总；逐文件显示上传中/失败/重试；失败不阻塞其他文件；完成后一次性 `onChange`；file input 加 `aria-label`，按钮保留键盘可操作。
- **验收标准**：5 个文件上传耗时接近单文件；单文件失败可单独重试；键盘可触发文件选择。

#### FE-04 列表状态写入 URL（P2）

- **现状**：[projects/page.tsx](<file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/app/(internal)/projects/page.tsx#L39-L58>) 用 `useState` 保存筛选与页码，筛选按钮只做 `invalidateQueries`（[projects/page.tsx](<file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/app/(internal)/projects/page.tsx#L131-L152>)）；刷新或分享链接会丢失视图；`meta` 还需手工断言。
- **Skills 依据**：`web-design-guidelines` → Navigation & State（URL 反映筛选/分页/标签状态）。
- **改进方案**：筛选、分页、标签页写入 query params（`useSearchParams` + `router.replace`，或评估引入 `nuqs`）；以 URL 为唯一状态源；去掉多余的“筛选”按钮或改为提交式查询；配合 FE-01 使用 `apiList` 的类型化 `meta`。
- **验收标准**：刷新保持筛选与页码；链接可复现视图；浏览器前进/后退正确。

#### FE-05 首屏包体与 Providers 作用域（P2）

- **现状**：根布局对所有路由挂载 TanStack Query（[layout.tsx](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/app/layout.tsx#L21-L31)），登录/改密等认证页不需要；`next.config.ts` 未设置 `poweredByHeader` 与安全响应头（[next.config.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/next.config.ts#L5-L18)）；未建立 bundle 基线。
- **Skills 依据**：`next-bundle-optimizer`（先 audit、后 fix）、`vercel-react-best-practices`（包体优化）。
- **改进方案**：先按 `next-bundle-optimizer` 运行 `pnpm exec next analyze` 建立基线（本轮只审计，不改依赖）；将 `Providers` 下移到 `(internal)` 与 `supplier/(portal)` 布局，认证页保持无 Query；`next.config.ts` 增加 `poweredByHeader: false` 与统一 `headers()`；字体是否裁剪由基线数据决定，不先动。
- **验收标准**：登录路由客户端 JS 有前后对比数据；analyzer 报告留存；安全响应头可在响应中看到。

---

### 4.6 UI 与可访问性

#### UI-01 Modal 焦点管理与语义（P1）

- **现状**：[modal.tsx](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/components/ui/modal.tsx#L22-L65) 只处理 Escape；无焦点陷阱、初始焦点、焦点还原、`aria-labelledby`、背景 `inert`、滚动锁定，遮罩不可点击关闭，`overscroll-behavior` 未设置。
- **Skills 依据**：`web-design-guidelines` → Accessibility / Focus States / Touch & Interaction；`heroui-react`（Modal/AlertDialog 自带焦点管理）。
- **改进方案**：优先用 HeroUI v3 `Modal` / `AlertDialog` 包装现有 `open/title/description/onClose/footer/wide` API（安装包已提供，调用点改动最小）；若保留自研，则补齐 focus trap、初始焦点、焦点还原、`aria-labelledby/aria-describedby`、body 滚动锁、遮罩关闭、`overscroll-behavior: contain`。
- **验收标准**：Tab 不逃出弹窗；关闭后焦点回到触发按钮；读屏朗读标题/描述；Esc 与遮罩行为一致。

#### UI-02 销毁性操作统一确认（P1）

- **现状**：至少 7 处使用 `window.confirm`（[projects/[projectId]/client.tsx](<file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/app/(internal)/projects/[projectId]/client.tsx#L168>)、[orders/[orderId]/client.tsx](<file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/app/(internal)/orders/[orderId]/client.tsx#L114-L114>)、[inquiries client.tsx](<file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/app/(internal)/projects/[projectId]/inquiries/[inquiryId]/client.tsx#L289-L289>)、[admin/users/page.tsx](<file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/app/(internal)/admin/users/page.tsx#L328-L344>) 等），样式不可控、移动端体验差、无法展示影响范围。
- **Skills 依据**：`web-design-guidelines` → Destructive actions need confirmation modal；`heroui-react` → AlertDialog。
- **改进方案**：统一 `ConfirmDialog`（基于 UI-01），支持危险按钮、影响说明、确认中 loading；归档/作废/删除/停用/取消订单全部替换。
- **验收标准**：所有销毁性操作可用键盘完成确认；取消不产生请求；确认期间按钮不可重复点击。

#### UI-03 表单错误与读屏关联（P1）

- **现状**：业务表单有 `<label>` 但错误文本未与控件关联（如[user-form-modal.tsx](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/components/admin/user-form-modal.tsx#L123-L190)）；异步错误容器没有 `role="alert"`/`aria-live`（[login-form.tsx](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/components/auth/login-form.tsx#L103-L107)）；提交失败不聚焦首个错误。
- **Skills 依据**：`web-design-guidelines` → Forms / Accessibility；`heroui-react`（TextField/Label/Description/FieldError 复合组件）。
- **改进方案**：错误元素加 `id`，控件加 `aria-describedby` 与 `aria-invalid`；错误容器 `role="alert"`；提交失败聚焦首个错误；用户名/邮箱 `spellCheck={false}`；认证表单改用 HeroUI `TextField/Label/Description/FieldError`。
- **验收标准**：读屏能读出字段错误；键盘提交后焦点落到首个错误；不存在“无关联 label”的控件。

#### UI-04 焦点可见性与导航语义（P1）

- **现状**：[form.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/components/ui/form.ts#L1-L21) 输入框使用 `outline-none` + `focus:ring-2 focus:ring-blue-100`（低对比、非 `focus-visible`）；所有按钮类没有 `focus-visible` 样式；导航链接没有 `aria-current`；页面缺少跳过导航链接。
- **Skills 依据**：`web-design-guidelines` → Focus States / Accessibility / Hover & Interactive States。
- **改进方案**：统一 `focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600`（或高对比 ring）；保持鼠标点击无焦点环；导航加 `aria-current="page"`；`main` 加 `id="main"` 与 skip link；提升 hover/active 对比。
- **验收标准**：仅键盘操作时焦点清晰可见；Lighthouse/axe 无 focus 与对比度 critical；当前导航项可被读屏识别。

#### UI-05 全局与长内容细节（P2）

- **现状**：[globals.css](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nextjs/app/globals.css#L20-L40) 未处理 `prefers-reduced-motion`、`color-scheme`；根布局无 `theme-color`；部分金额/数量列未加 `tabular-nums`；长供应商名/文件名截断不统一。
- **Skills 依据**：`web-design-guidelines` → Animation / Typography / Content Handling / Dark Mode & Theming。
- **改进方案**：`@media (prefers-reduced-motion: reduce)` 关闭非必要动画（含 spinner 装饰性旋转）；`html { color-scheme: light }`；补 `theme-color`；金额列统一 `tabular-nums`；表格/卡片文本加 `truncate` + 父级 `min-w-0`。
- **验收标准**：减少动态模式下无旋转/过渡；移动端长文本不撑破布局；数值列对齐。

---

### 4.7 错误处理、安全响应头与可观测性

#### OPS-01 异常映射补全（P1）

- **现状**：[all-exceptions.filter.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/common/filters/all-exceptions.filter.ts#L70-L107) 只处理 P2002；P2025（记录不存在）会落到 500；P2034（写冲突）无处理；`requestId` 兜底随机生成（[all-exceptions.filter.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/common/filters/all-exceptions.filter.ts#L93-L94)），可能与响应头不一致；5xx 日志缺少请求上下文与耗时。
- **Skills 依据**：项目规则“禁止把数据库错误直接暴露”；NestJS 异常过滤器最佳实践。
- **改进方案**：映射 P2025→404、P2034→409（提示重试）、P2003→409（若后续启用外键）；统一使用中间件注入的 `requestId`；日志记录 method/path/status/duration/actor；4xx 不打 stack，5xx 打完整上下文；详情只在开发环境回传。
- **验收标准**：删除不存在的资源返回 404 而非 500；日志可按 `requestId` 关联；响应头与 body 的 `requestId` 一致。

#### OPS-02 统一安全响应头（P1）

- **现状**：仅局部响应设置 `nosniff`（[response-envelope.interceptor.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/common/interceptors/response-envelope.interceptor.ts#L50-L50)、[files.controller.ts](file:///home/cliff/Documents/Projects/supplier-microplatform/supplier-microplatform-nestjs/src/storage/files.controller.ts#L90-L90)）；无 CSP、frame、referrer、permissions、HSTS；Next 未配置 `headers()`；Express 未接入 helmet。
- **Skills 依据**：`better-auth-security-best-practices`（CSRF/可信来源/HTTPS）；Web 安全基线。
- **改进方案**：Next `headers()` 统一设置 CSP（`frame-ancestors 'none'`、`object-src 'none'` 等）、`X-Frame-Options: DENY`、`Referrer-Policy: strict-origin-when-cross-origin`、`Permissions-Policy`，生产加 HSTS；后端中间件统一设置 API 安全头；避免在拦截器里零散设置。
- **验收标准**：首页与 API 响应均含预期安全头；CSP 不阻断现有页面；生产 HSTS 仅 HTTPS 生效。

#### OPS-03 可观测性与生产遥测（P2）

- **现状**：仅启动日志与异常日志；无慢请求/慢查询指标；后端 AGENTS.md 指定生产使用 NestJS Observe，但 `ObserveModule` 尚未注册。
- **Skills 依据**：NestJS AGENTS.md（Observe）；项目规则“生产问题以数据为准”。
- **改进方案**：接入 `@nestjs/observe`（需要密钥）或先做结构化日志 + 请求耗时/慢查询指标；开发环境开启 Prisma query 日志；cron 任务记录耗时与处理量；保留现有健康检查并补充存储/邮件探活。
- **验收标准**：可从日志定位慢请求的 route 与耗时；接入 Observe 后能看到错误 trace；健康检查覆盖数据库、存储目录、SMTP 配置。

#### OPS-04 补齐关键测试（P2）

- **现状**：后端有 14 个 spec，前端仅 `status-chip` 与 `format`；并发、权限矩阵、限流、上传等关键路径无自动化覆盖。
- **Skills 依据**：`nextjs-vitest-setup`、`playwright-e2e-setup`；项目规则“提交前 lint/test/build”。
- **改进方案**：后端新增：报价金额校验、并发提交、选标幂等、附件访问矩阵、真实 IP 限流、重置撤销会话、评级并发；前端新增：`api-client` 解析、`ConfirmDialog` 键盘、上传并行；E2E 覆盖「登录 → 强制改密 → 建项目 → 询价 → 报价 → 选标」。
- **验收标准**：新增用例进入默认测试命令；关键路径 CI 稳定；覆盖率为基线而非硬指标。

---

### 4.8 文档与约定同步

#### DOC-01 文档与 ADR 同步（P1）

- **现状**：`docs/api.md`、`data-model.md`、`pages.md`、`architecture.md` 与现状基本一致，但本轮涉及的限流存储、会话策略、附件权限、邮件异步、编号生成都属于架构决策。
- **Skills 依据**：项目规则“修改接口/表结构/页面路由时同步文档；关键架构决策先写 ADR”。
- **改进方案**：每项落地前新增 ADR（如 `0008-rate-limit-storage.md`、`0009-daily-sequence.md`、`0010-mail-outbox.md`、`0011-attachment-access-matrix.md`）；同步更新 API（限流/错误码/权限）、数据模型（`rate_limit`、`daily_sequence`、索引）、页面（URL 状态、确认弹窗）、架构（会话与附件矩阵）；更新本文状态。
- **验收标准**：文档与实现同 PR；ADR 包含背景/决策/后果；`requirements.md` 勾选完成项。

#### DOC-02 校准 Skills 与项目规则冲突（P2）

- **现状**：`.trae/skills/hero-ui-v3/SKILL.md` 示例使用 `color="primary"`、`isLoading`，而安装的 `@heroui/react@3.2.7` 中 `Button` 类型为 `variant` 与 `isDisabled`；`web-design-guidelines` 要求确认弹窗，而项目规则写“弹窗只用 `components/ui/modal.tsx`”，两者需要用“提升现有 Modal”来统一。
- **Skills 依据**：`heroui-react`（以组件类型定义为准）、`web-design-guidelines`。
- **改进方案**：用安装版本类型修正 skill 示例；补充“认证表单使用 HeroUI `TextField/Label/FieldError`”；在项目规则中明确“可访问性优先，Modal 统一走同一实现（自研或 HeroUI 包装，二选一）”。
- **验收标准**：skill 示例可直接编译；按 skill 写出的代码通过 lint 与类型检查；规则冲突有明确结论。

---

## 5. 优先级与实施批次

| 批次 | 目标 | 需求项 |
| --- | --- | --- |
| 批次 1 | 先堵安全与数据正确性漏洞 | FILE-01、DATA-01、AUTH-01、PWD-01、PWD-02 |
| 批次 2 | 一致性与可用性 | AUTH-02、AUTH-03、AUTH-05、PWD-03、PWD-04、DATA-02、DATA-03、DATA-04、FILE-02、MAIL-01、FE-01、FE-02、FE-03、UI-01、UI-02、UI-03、UI-04、OPS-01、OPS-02、DOC-01 |
| 批次 3 | 体验与工程打磨 | 其余 P2 项 |

实施约定：

- 每一批结束都要跑通仓库规则中的提交前检查，并更新本文状态。
- 涉及 Schema 的改动（`rate_limit`、`daily_sequence`、索引）必须附带迁移文件，并在 README 或 `docs/data-model.md` 写清本地应用方式。
- 不引入新依赖，除非现有依赖确实无法满足；引入前在 ADR 中记录评估结论。

---

## 6. 验收清单

每批完成后至少执行：

```bash
# 后端
cd supplier-microplatform-nestjs
pnpm lint && pnpm test && pnpm build

# 前端
cd supplier-microplatform-nextjs
pnpm lint && pnpm exec vitest run && pnpm build
```

补充验收：

- [x] 供应商可下载本企业订单的内部回传合同与签署版验收单（FILE-01）。
- [x] 修改 `totalPrice` 的报价请求被拒绝，订单金额等于服务端计算值（DATA-01）。
- [x] 反向代理后限流按真实客户端 IP 生效，重启后仍生效（AUTH-01）。
- [x] 重置密码后旧会话立即失效（PWD-02）。
- [x] 停用供应商后其账号立即无法访问（AUTH-05，会话解析与事务撤销单测覆盖）。
- [ ] 并发提交报价/评级/编号无丢失更新（DATA-02/03/04；原子实现与冲突分支单测已完成，数据库并发压力数量验收未执行）。
- [x] SMTP 故障时业务接口不阻塞（MAIL-01，异步挂起投递不阻塞入队、失败重试与最终状态单测覆盖）。
- [x] 弹窗焦点不逃逸、销毁性操作有统一确认（UI-01/02，组件键盘与防重复测试覆盖）。
- [x] 首页与 API 均返回安全响应头（OPS-02；生产 HTTP/代理 HTTPS 实测通过，HSTS 仅在代理 HTTPS 请求返回）。
- [x] `requirements.md`、`docs/*`、ADR 与实现一致（DOC-01）。

### 6.1 未执行的专项验收

以下不是本轮已通过的结论，后续如需生产性能/合规签字应单独执行：

1. 1 万次认证请求内存趋势、两个真实进程的共享限流验证。
2. 20 路报价、50 路编号、10 路评级的真实数据库并发数量验收。
3. 10 万条临时附件清理的内存与超时验证，以及两个实例同时执行 cron 的现网观测。
4. `EXPLAIN` 索引命中与 1000 条数据列表 P95 < 200ms 测量。
5. 真实 SMTP 故障下业务接口 1 秒 SLA 计时；本轮用挂起/失败的 mock 验证不等待 SMTP 与重试状态。
6. 浏览器完整业务链路、Lighthouse/axe 和 375/768/1440px 人工视觉验收。当前环境缺少 `next-dev-loop` 要求的 `agent-browser`，未宣称该工作流通过。
7. 前端完整首屏网络瀑布与真实传输量测量；当前仅留存 Next Analyze 客户端 JS 模块对比。
8. GitHub Actions 远端运行；CI 配置已提交到工作区，但本地验证不等同于远端 workflow 成功。
9. NestJS Observe 生产接入；当前采用其替代方案的结构化请求/慢查询/定时任务日志，未配置需要密钥的 Observe。

---

## 7. 明确不做（非目标）

- 不为了减少代码行数做纯重构；不把“拆分文件”本身当作目标（仅当新增测试或职责边界确实需要时才拆分）。
- 不改变已确认的业务状态机语义（询价/订单/合同/验收/发票），本轮只修数据完整性与并发。
- 不新增公开注册、OAuth、多租户、审批流等新功能。
- 不调整整体视觉风格与导航结构，只补可访问性、焦点与交互语义。
- 不在本轮引入队列、`nuqs`、`file-type` 等依赖；先出评估结论，再决定是否进入实现批次。

---

## 8. 已确认的实施决策

1. 新密码最小长度为 12、最大 256；存量密码不强制升级，新账号使用 16 位一次性初始密码并强制改密。
2. 两端会话统一 8 小时、1 小时滑动更新、敏感操作要求 15 分钟新鲜会话；前端会话查询可缓存 60 秒，但业务守卫禁用 Cookie 缓存并读取数据库，因此停用/撤销没有 60 秒延迟。
3. 邮件采用现有依赖实现进程内异步任务、数据库持久日志、指数退避与租约恢复，不引入 BullMQ 或新队列依赖。
4. 供应商可读受邀询价附件，以及本企业订单的内部/供应商上传合同回传、签署版验收单、发票/请款附件；跨企业仍拒绝。
5. 报价不允许通过含税价/折扣改变计算关系，`totalPrice` 必须严格等于服务端按 `quantity × unitPrice` 计算并 half-up 保留两位的结果；未新增折扣字段。
6. 登录成功、失败与主动登出纳入审计；失败日志不记录密码、Cookie 或令牌。
