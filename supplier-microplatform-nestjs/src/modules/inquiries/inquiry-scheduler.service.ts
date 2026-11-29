import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { DatabaseLockService } from '../../common/locks/database-lock.service.js';
import { InquiriesService } from './inquiries.service.js';

const CLOSE_EXPIRED_LOCK_KEY = 812_601;

@Injectable()
export class InquirySchedulerService {
  private readonly logger = new Logger(InquirySchedulerService.name);

  constructor(
    private readonly inquiries: InquiriesService,
    private readonly locks: DatabaseLockService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async closeExpiredInquiries(): Promise<void> {
    const startedAt = Date.now();
    try {
      const result = await this.locks.runExclusive(
        CLOSE_EXPIRED_LOCK_KEY,
        () => this.inquiries.closeExpired(),
      );
      if (!result.acquired) {
        this.logger.debug('未获得到期询价任务锁，本实例跳过');
        return;
      }
      const count = result.value ?? 0;
      this.logger.log(
        `到期询价任务完成：关闭 ${count} 个，耗时 ${Date.now() - startedAt}ms`,
      );
    } catch (error) {
      this.logger.error(
        `自动关闭到期询价失败（耗时 ${Date.now() - startedAt}ms）: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }
}
