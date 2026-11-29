import { describe, expect, it, vi } from 'vitest';
import { SettingsService, SettingKey } from './settings.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { Env } from '../../config/env.js';

const env = { APP_URL: 'http://localhost:3000' } as Env;

function service(
  rows: Array<{ key: string; value: string }> = [],
  envOverrides: Partial<Env> = {},
) {
  const tx = {
    systemSetting: { upsert: vi.fn(async () => ({})) },
  };
  const prisma = {
    systemSetting: {
      findMany: vi.fn(async () => rows),
      findUnique: vi.fn(async ({ where }: { where: { key: string } }) => {
        const row = rows.find((item) => item.key === where.key);
        return row ?? null;
      }),
      upsert: vi.fn(async () => ({})),
    },
    $transaction: vi.fn(async (callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  return {
    settings: new SettingsService(
      { ...env, ...envOverrides },
      prisma as unknown as PrismaService,
    ),
    prisma,
    tx,
  };
}

describe('SettingsService', () => {
  it('无配置时返回默认值', async () => {
    const { settings } = service();
    await expect(settings.getAll()).resolves.toEqual({
      [SettingKey.platformName]: '供应商微平台',
      [SettingKey.platformUrl]: 'http://localhost:3000',
      [SettingKey.contactName]: '',
      [SettingKey.contactPhone]: '',
      [SettingKey.contactEmail]: '',
    });
  });

  it('数据库配置覆盖默认值', async () => {
    const { settings } = service([
      { key: SettingKey.platformName, value: '采购平台' },
      { key: SettingKey.contactEmail, value: 'buyer@local.test' },
    ]);
    await expect(settings.getPlatformInfo()).resolves.toMatchObject({
      name: '采购平台',
      url: 'http://localhost:3000',
      contactEmail: 'buyer@local.test',
    });
  });

  it('get 找不到时返回 fallback', async () => {
    const { settings } = service();
    await expect(settings.get('missing', 'default')).resolves.toBe('default');
  });

  it('setMany 在同一事务内逐项 upsert', async () => {
    const { settings, prisma, tx } = service();
    await settings.setMany({ 'platform.name': '新平台', 'platform.url': 'http://x' });
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.systemSetting.upsert).toHaveBeenCalledTimes(2);
    expect(tx.systemSetting.upsert).toHaveBeenCalledWith({
      where: { key: 'platform.name' },
      create: { key: 'platform.name', value: '新平台' },
      update: { value: '新平台' },
    });
  });

  it('拒绝非 HTTP(S) 平台地址', async () => {
    const { settings, prisma } = service();
    await expect(
      settings.setMany({ 'platform.url': 'javascript:alert(1)' }),
    ).rejects.toThrow('平台地址仅允许 HTTP 或 HTTPS 协议');
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('生产环境要求 HTTPS 平台地址', async () => {
    const { settings } = service([], { NODE_ENV: 'production' });
    await expect(
      settings.setMany({ 'platform.url': 'http://example.com' }),
    ).rejects.toThrow('生产环境平台地址必须使用 HTTPS');
  });
});
