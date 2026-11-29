import { describe, expect, it, vi } from 'vitest';
import {
  CodeService,
  dailyCode,
  daysFromNow,
  formatShanghaiDateTime,
  generateDailyCode,
  shanghaiDateStamp,
} from './codes.js';

describe('shanghaiDateStamp', () => {
  it('按 Asia/Shanghai 跨日计算日期', () => {
    // UTC 17:00 已是上海次日 01:00
    expect(shanghaiDateStamp(new Date('2026-11-24T17:00:00Z'))).toBe('20261125');
    expect(shanghaiDateStamp(new Date('2026-11-24T15:59:59Z'))).toBe('20261124');
  });
});

describe('dailyCode', () => {
  it('生成四位补零的业务编号', () => {
    expect(dailyCode('PRJ', 7, new Date('2026-11-24T02:00:00Z'))).toBe(
      'PRJ-20261124-0007',
    );
    expect(dailyCode('ORD', 1234, new Date('2026-11-24T02:00:00Z'))).toBe(
      'ORD-20261124-1234',
    );
  });
});

describe('generateDailyCode', () => {
  it('跳过已存在的编号', async () => {
    const taken = new Set(['INQ-20261124-0001', 'INQ-20261124-0002']);
    const exists = vi.fn(async (code: string) => taken.has(code));

    await expect(
      generateDailyCode('INQ', exists, new Date('2026-11-24T02:00:00Z')),
    ).resolves.toBe('INQ-20261124-0003');
    expect(exists).toHaveBeenCalledTimes(3);
  });
});

describe('formatShanghaiDateTime', () => {
  it('空值返回占位符', () => {
    expect(formatShanghaiDateTime(null)).toBe('-');
    expect(formatShanghaiDateTime(undefined)).toBe('-');
  });

  it('按上海时区展示日期时间', () => {
    const text = formatShanghaiDateTime(new Date('2026-11-24T13:05:00Z'));
    expect(text).toContain('2026');
    expect(text).toContain('11');
    expect(text).toContain('24');
    expect(text).toContain('21:05');
  });
});

describe('daysFromNow', () => {
  it('按天数偏移', () => {
    const from = new Date('2026-11-24T00:00:00Z');
    expect(daysFromNow(7, from).toISOString()).toBe('2026-12-01T00:00:00.000Z');
  });
});

describe('CodeService', () => {
  it('在调用方事务客户端内原子递增当日序列', async () => {
    const tx = {
      dailySequence: {
        upsert: vi.fn(async () => ({ value: 7 })),
      },
    };
    const codes = new CodeService({ dailySequence: tx.dailySequence } as never);
    const date = new Date('2026-11-24T17:00:00Z');

    await expect(codes.next('INQ', tx as never, date)).resolves.toBe(
      'INQ-20261125-0007',
    );
    expect(tx.dailySequence.upsert).toHaveBeenCalledWith({
      where: { prefix_day: { prefix: 'INQ', day: '20261125' } },
      create: { prefix: 'INQ', day: '20261125', value: 1 },
      update: { value: { increment: 1 } },
      select: { value: true },
    });
  });

  it('序列初始化唯一冲突时重试原子递增', async () => {
    const upsert = vi
      .fn()
      .mockRejectedValueOnce({ code: 'P2002' })
      .mockResolvedValueOnce({ value: 2 });
    const codes = new CodeService({ dailySequence: { upsert } } as never);

    await expect(
      codes.next('ORD', undefined, new Date('2026-11-24T02:00:00Z')),
    ).resolves.toBe('ORD-20261124-0002');
    expect(upsert).toHaveBeenCalledTimes(2);
  });
});
