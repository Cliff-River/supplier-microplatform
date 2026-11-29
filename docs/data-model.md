# 数据模型

> 对应需求：[数据模型设计](./spec-v1.6.md#5-数据模型设计)、[ADR-002](./adr/0002-prisma-relation-mode.md)。
> Schema 单一事实来源：`supplier-microplatform-nestjs/prisma/schema.prisma`。

## 1. 设计原则

- 主键统一 `cuid()` 字符串；业务编号另设唯一字段（`supplier.code`、`project.code`、`inquiry.code`、`order.orderNo`）。
- Prisma `relationMode = "prisma"`，不创建数据库外键，一致性由应用层与事务保证。
- 金额 `Decimal(16,2)`，数量 `Decimal(14,3)`，评分 `Decimal(3,1)`；接口以字符串返回，避免 JS 浮点误差。
- 时间使用 `DateTime`（UTC 存储），展示按 `Asia/Shanghai`。
- 软删除：账号使用 `isActive=false` + `deletedAt`；业务数据不物理删除，项目通过 `ARCHIVED` 冻结。
- 附件与业务分离：`attachment` 先以 `TEMP` 上传，提交时绑定 `scope/scopeId`。

## 2. 枚举

| 枚举 | 取值 | 用途 |
| --- | --- | --- |
| `InternalRole` | `ADMIN` / `MEMBER` | 内部用户角色 |
| `SupplierStatus` | `ACTIVE` / `DISABLED` | 供应商与供应商账号状态 |
| `VisibilityScope` | `ALL` / `SPECIFIED` | 供应商对内部用户可见范围 |
| `ProjectStatus` | `ACTIVE` / `ARCHIVED` | 项目状态 |
| `InquiryStatus` | `DRAFT` / `OPEN` / `CLOSED` / `AWARDED` / `CANCELLED` | 询价项状态 |
| `InviteMailStatus` | `PENDING` / `SENT` / `FAILED` | 询价邀请邮件状态 |
| `OrderStatus` | `PENDING_CONTRACT` / `IN_PROGRESS` / `COMPLETED` / `CANCELLED` | 订单履约状态 |
| `ContractStatus` | `PENDING_SUBMISSION` / `SUBMITTED` / `RETURNED` / `COMPLETED` | 合同往来状态 |
| `AcceptanceStatus` | `UPLOADED` / `SIGNED` | 验收单状态 |
| `AttachmentScope` | `TEMP` / `PROJECT` / `INQUIRY` / `QUOTE` / `CONTRACT` / `ORDER` / `INVOICE` / `SUPPLIER` | 附件归属 |
| `AttachmentKind` | `GENERAL` / `QUOTE_FILE` / `CONTRACT_FILE` / `ACCEPTANCE_FILE` / `SIGNED_ACCEPTANCE` / `INVOICE_FILE` / `PAYMENT_REQUEST` | 附件类型 |
| `UploaderType` | `INTERNAL` / `SUPPLIER` | 上传者类型 |
| `AuditActorType` | `INTERNAL` / `SUPPLIER` / `SYSTEM` | 审计操作者类型 |
| `MailStatus` | `PENDING` / `PROCESSING` / `SENT` / `FAILED` | 邮件待投递、投递租约、成功与最终失败状态 |

## 3. 表清单

### 3.1 账号与会话（Better Auth）

| 表 | 关键字段 | 说明 |
| --- | --- | --- |
| `internal_user` | `email` 唯一、`username` 唯一、`role`、`phone`、`isActive`、`mustChangePassword`、`deletedAt` | 内部用户 |
| `internal_session` | `token` 唯一、`userId`、`expiresAt` | 内部会话 |
| `internal_account` | `userId`、`providerId`、`password` | 内部密码凭证 |
| `internal_verification` | `identifier`、`value`、`expiresAt` | 内部重置密码令牌 |
| `supplier_user` | `email`/`username` 唯一、`supplierId`、`title`、`isPrimary`、`isActive`、`mustChangePassword` | 供应商账号，绑定唯一供应商 |
| `supplier_session` / `supplier_account` / `supplier_verification` | 同内部 | 供应商会话、凭证、令牌 |
| `rate_limit` | `key` 唯一、`count`、毫秒级 `lastRequest` | 两套 Better Auth 实例共享的数据库限流计数，过期记录由 Better Auth 清理 |

本地应用本轮迁移：`cd supplier-microplatform-nestjs && pnpm db:deploy`。

### 3.2 业务表

| 表 | 关键字段 | 关系与约束 |
| --- | --- | --- |
| `supplier` | `code` 唯一、`name`、`status`、`visibilityScope`、`ratingAvg`、`ratingCount`、`createdByUserId` | 供应商档案 |
| `supplier_visibility_user` | `supplierId`、`userId` | 唯一 `(supplierId,userId)`；`SPECIFIED` 时的可见用户 |
| `supplier_rating` | `supplierId`、`ratedByUserId`、`inquiryId`、三维评分、`score`、`comment` | 唯一 `(supplierId,ratedByUserId,inquiryId)`，重复评价为更新 |
| `project` | `code` 唯一、`name`、联系人三字段、`status`、`createdByUserId`、`archivedAt` | 项目容器 |
| `inquiry` | `code` 唯一、`projectId`、`title`、`quantity`、`unit`、`deadline`、`status`、`openedAt/closedAt/awardedAt` | 一个项目多个询价项 |
| `inquiry_supplier` | `inquiryId`、`supplierId`、`mailStatus`、`sentAt` | 唯一 `(inquiryId,supplierId)`；受邀供应商 |
| `quote` | `inquiryId`、`supplierId`、`unitPrice`、`totalPrice`、`quantitySnapshot`、`unitSnapshot`、`calculationRuleVersion`、`currency`、`deliveryDays`、`validUntil`、`note`、`version` | 唯一 `(inquiryId,supplierId)`；修改时 `version+1`；新报价保存数量、单位与计算规则快照，历史快照可空 |
| `order` | `orderNo` 唯一、`projectId`、`inquiryId` 唯一、`supplierId`、`quoteId` 唯一、`amount`、`status`、`completedAt` | 一标一单；`inquiryId` 唯一兜底重复下单 |
| `contract` | `orderId` 唯一、`status`、`supplierNote`、`submittedAt/returnedAt/completedAt` | 订单创建时同步创建，初始 `PENDING_SUBMISSION` |
| `contract_file` | `contractId`、`attachmentId`、`direction`、`uploadedByType`、`uploadedById` | 合同多轮文件（供应商提交 / 内部回传） |
| `acceptance_certificate` | `orderId` 唯一、`status`、`supplierFileId`、`signedFileId`、签署人与时间 | 可选验收单，每单最多一条 |
| `invoice` | `orderId`、`supplierId`、`invoiceNo`、`amount`、`currency`、`note`、提交人 | 可多次提交；本期仅记录 |

### 3.3 支撑表

| 表 | 关键字段 | 说明 |
| --- | --- | --- |
| `attachment` | `scope`、`scopeId`、`kind`、`fileName`、`mimeType`、`size`、`storageKey`、上传者、`expiresAt` | 本地附件元数据；`TEMP` 可设置过期 |
| `audit_log` | `actorType`、`actorId`、`action`、`targetType`、`targetId`、`summary`、`beforeData/afterData`、`ip` | 关键操作审计 |
| `mail_log` | `templateKey`、`toEmails`、`subject`、`status`、`attempts`、`nextAttemptAt`、`lockedAt`、`error`、`relatedType/relatedId`、`payload`、`sentAt` | 进程内异步邮件任务；`payload` 仅存模板参数与附件 ID，失败指数退避，租约过期可恢复 |
| `daily_sequence` | 复合主键 `(prefix,day)`、`value` | `INQ` / `ORD` / `SUP` 按上海日历日原子递增，业务表唯一索引继续兜底 |
| `system_setting` | `key` 主键、`value` | 平台名称、地址、默认联系人等 |

关键补充索引：`session(expiresAt)`、`inquiry(createdByUserId)`、`order(createdByUserId)`、`attachment(expiresAt)`、`audit_log(action,createdAt)`、`mail_log(status,nextAttemptAt)`、`mail_log(templateKey,createdAt)`。

## 4. 关系图

```mermaid
erDiagram
    SUPPLIER ||--o{ SUPPLIER_USER : has
    SUPPLIER ||--o{ SUPPLIER_VISIBILITY_USER : visible_to
    SUPPLIER ||--o{ SUPPLIER_RATING : rated
    SUPPLIER ||--o{ INQUIRY_SUPPLIER : invited
    SUPPLIER ||--o{ QUOTE : submits
    SUPPLIER ||--o{ ORDER : wins
    PROJECT ||--o{ INQUIRY : contains
    INQUIRY ||--o{ INQUIRY_SUPPLIER : invites
    INQUIRY ||--o{ QUOTE : receives
    INQUIRY ||--o| ORDER : awards
    QUOTE ||--o| ORDER : becomes
    ORDER ||--o| CONTRACT : has
    ORDER ||--o| ACCEPTANCE_CERTIFICATE : has
    ORDER ||--o{ INVOICE : has
    CONTRACT ||--o{ CONTRACT_FILE : files
```

## 5. 一致性规则

1. **选标事务**：询价 `CLOSED` 且未定标 → 条件更新为 `AWARDED`，同时创建 `order`、`contract` 与选标审计；`order.inquiryId` / `quoteId` 唯一约束防止重复下单。
2. **报价**：仅 `OPEN` 且 `now < deadline` 可提交；总价由服务端按 `quantity × unitPrice` 以 half-up 保留两位小数，重复提交更新原记录、刷新数量/单位/规则快照并 `version+1`。报价写入、附件绑定使用同一事务，版本条件更新冲突返回 409。
3. **订单完成**：仅项目创建者或管理员；完成后 `completedAt` 写入，服务端拒绝合同/验收/发票的新提交。
4. **验收单**：签署前可重传；签署后禁止替换；订单完成后仍可签署已上传验收单。
5. **发票**：订单未完成时可多次提交；不校验金额上限与重复发票号（ADR-007）。
6. **评级聚合**：评分写入、供应商行 `FOR UPDATE` 锁与聚合更新在同一事务完成；重复评分由唯一键返回 409。
7. **归档**：项目 `ARCHIVED` 后所有写操作被服务端拒绝，页面只读。
8. **业务编号**：`daily_sequence` 在调用方事务内原子 upsert/increment；失败事务可能留下编号空洞，因此保证唯一与单调，不承诺绝对连续。
9. **邮件任务**：`PENDING → PROCESSING → SENT`；临时失败回到 `PENDING` 并设置 `nextAttemptAt`，最多自动尝试 5 次后 `FAILED`，管理员可人工重试。`lockedAt` 用于恢复异常中断的投递租约。
10. **无外键对账**：每日只读检查订单→询价/报价/供应商及附件→业务归属，发现孤儿只告警，不自动删除。

## 6. 迁移与种子

```bash
cd supplier-microplatform-nestjs
pnpm db:generate     # 生成 Prisma Client 到 src/generated/prisma
pnpm db:ensure       # 确保数据库存在
pnpm db:migrate      # 开发：创建/应用迁移
pnpm db:deploy       # 生产/CI：应用已有迁移
pnpm db:seed         # 初始化管理员与基础设置
pnpm db:studio       # 可视化查看数据
pnpm exec tsx scripts/check-orphans.ts  # 只读孤儿数据对账
```

- 迁移目录：`prisma/migrations/`。
- 种子：`prisma/seed.ts`，使用 `SEED_ADMIN_*` 环境变量创建或修正管理员；已有管理员不会被重置密码。
- 修改 Schema 后必须重新 `db:generate`，否则类型与运行时不一致。
