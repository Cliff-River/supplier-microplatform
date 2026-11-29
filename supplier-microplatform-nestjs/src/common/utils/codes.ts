import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';

const SHANGHAI_OFFSET_MS = 8 * 60 * 60 * 1000;

type DatabaseClient = Prisma.TransactionClient | PrismaService;
export type DailyCodePrefix = 'INQ' | 'ORD' | 'SUP';

/** 返回 Asia/Shanghai 时区下的 YYYYMMDD */
export function shanghaiDateStamp(date = new Date()): string {
  const local = new Date(date.getTime() + SHANGHAI_OFFSET_MS);
  const year = local.getUTCFullYear();
  const month = `${local.getUTCMonth() + 1}`.padStart(2, '0');
  const day = `${local.getUTCDate()}`.padStart(2, '0');
  return `${year}${month}${day}`;
}

export function dailyCode(prefix: string, seq: number, date = new Date()): string {
  return `${prefix}-${shanghaiDateStamp(date)}-${`${seq}`.padStart(4, '0')}`;
}

export function daysFromNow(days: number, from = new Date()): Date {
  return new Date(from.getTime() + days * 24 * 60 * 60 * 1000);
}

/** 生成形如 PREFIX-YYYYMMDD-0001 的日序号业务编号 */
export async function generateDailyCode(
  prefix: string,
  exists: (code: string) => Promise<boolean>,
  date = new Date(),
): Promise<string> {
  for (let i = 1; i <= 200; i += 1) {
    const code = `${prefix}-${shanghaiDateStamp(date)}-${`${i}`.padStart(4, '0')}`;
    if (!(await exists(code))) return code;
  }
  return `${prefix}-${shanghaiDateStamp(date)}-${Date.now().toString().slice(-6)}`;
}

export function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error as { code?: string }).code === 'P2002'
  );
}

export function uniqueConstraintTargets(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('meta' in error)) {
    return '';
  }
  const meta = (error as { meta?: unknown }).meta;
  if (typeof meta !== 'object' || meta === null || !('target' in meta)) {
    return '';
  }
  const target = (meta as { target?: unknown }).target;
  if (Array.isArray(target)) return target.join(',');
  return typeof target === 'string' ? target : '';
}

@Injectable()
export class CodeService {
  constructor(private readonly prisma: PrismaService) {}

  /** 在调用方事务内原子递增当日序列。 */
  async next(
    prefix: DailyCodePrefix,
    client: DatabaseClient = this.prisma,
    date = new Date(),
  ): Promise<string> {
    const day = shanghaiDateStamp(date);
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const sequence = await client.dailySequence.upsert({
          where: { prefix_day: { prefix, day } },
          create: { prefix, day, value: 1 },
          update: { value: { increment: 1 } },
          select: { value: true },
        });
        return dailyCode(prefix, sequence.value, date);
      } catch (error) {
        if (!isUniqueConstraintError(error) || attempt === 1) throw error;
      }
    }
    throw new Error('编号序列初始化失败');
  }
}

const dateTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
});

/** 以 Asia/Shanghai 展示日期时间，用于邮件等文本 */
export function formatShanghaiDateTime(date?: Date | null): string {
  if (!date) return '-';
  return dateTimeFormatter.format(date);
}
