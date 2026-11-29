import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DatabaseLockService } from '../common/locks/database-lock.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { StorageService } from './storage.service.js';

const TEMP_ATTACHMENT_TTL_MS = 24 * 60 * 60 * 1000;
const AUDIT_LOG_RETENTION_MS = 180 * 24 * 60 * 60 * 1000;
const CLEANUP_BATCH_SIZE = 500;
const FILE_DELETE_CONCURRENCY = 8;
const TEMP_CLEANUP_LOCK_KEY = 812_602;
const AUDIT_CLEANUP_LOCK_KEY = 812_603;

async function mapWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let index = 0;
  const runners = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (index < items.length) {
        const item = items[index];
        index += 1;
        if (item !== undefined) await worker(item);
      }
    },
  );
  await Promise.all(runners);
}

@Injectable()
export class AttachmentCleanupService {
  private readonly logger = new Logger(AttachmentCleanupService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly locks: DatabaseLockService,
  ) {}

  /** 每天分批清理超过 24 小时未绑定业务的临时附件。 */
  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async cleanupTempAttachments(now = new Date()): Promise<number> {
    const startedAt = Date.now();
    try {
      const result = await this.locks.runExclusive(
        TEMP_CLEANUP_LOCK_KEY,
        async () => {
          const cutoff = new Date(now.getTime() - TEMP_ATTACHMENT_TTL_MS);
          let cleaned = 0;
          while (true) {
            const attachments = await this.prisma.attachment.findMany({
              where: {
                scope: 'TEMP',
                OR: [{ createdAt: { lt: cutoff } }, { expiresAt: { lt: now } }],
              },
              select: { id: true },
              orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
              take: CLEANUP_BATCH_SIZE,
            });
            await mapWithConcurrency(
              attachments,
              FILE_DELETE_CONCURRENCY,
              async (attachment) => {
                await this.storage.remove(attachment.id);
              },
            );
            cleaned += attachments.length;
            if (attachments.length < CLEANUP_BATCH_SIZE) break;
          }
          return cleaned;
        },
      );
      if (!result.acquired) return 0;
      const cleaned = result.value ?? 0;
      this.logger.log(
        `临时附件清理完成：删除 ${cleaned} 个，耗时 ${Date.now() - startedAt}ms`,
      );
      return cleaned;
    } catch (error) {
      this.logger.error(
        `清理临时附件失败: ${error instanceof Error ? error.message : String(error)}`,
      );
      return 0;
    }
  }

  /** 审计日志保留 180 天，到期后删除。 */
  @Cron(CronExpression.EVERY_DAY_AT_3AM)
  async cleanupAuditLogs(now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - AUDIT_LOG_RETENTION_MS);
    try {
      const result = await this.locks.runExclusive(
        AUDIT_CLEANUP_LOCK_KEY,
        async () => {
          const deleted = await this.prisma.auditLog.deleteMany({
            where: { createdAt: { lt: cutoff } },
          });
          return deleted.count;
        },
      );
      const count = result.acquired ? (result.value ?? 0) : 0;
      if (count > 0) this.logger.log(`已清理 ${count} 条过期审计日志`);
      return count;
    } catch (error) {
      this.logger.error(
        `清理审计日志失败: ${error instanceof Error ? error.message : String(error)}`,
      );
      return 0;
    }
  }
}
