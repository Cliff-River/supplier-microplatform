import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DatabaseLockService } from '../common/locks/database-lock.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { findOrphans } from './orphan-checks.js';

const ORPHAN_CHECK_LOCK_KEY = 812_604;

@Injectable()
export class OrphanCheckService {
  private readonly logger = new Logger(OrphanCheckService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly locks: DatabaseLockService,
  ) {}

  @Cron(CronExpression.EVERY_DAY_AT_4AM)
  async reportDaily(): Promise<void> {
    try {
      const result = await this.locks.runExclusive(ORPHAN_CHECK_LOCK_KEY, () =>
        findOrphans(this.prisma),
      );
      if (!result.acquired || !result.value) return;
      if (result.value.total > 0) {
        this.logger.warn(`发现无外键孤儿数据: ${JSON.stringify(result.value)}`);
      } else {
        this.logger.log('孤儿数据检查通过：订单与附件业务归属完整');
      }
    } catch (error) {
      this.logger.error(
        `孤儿数据检查失败: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }
}
