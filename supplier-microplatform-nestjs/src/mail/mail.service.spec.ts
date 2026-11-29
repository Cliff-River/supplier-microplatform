import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MailService, mailRetryDelay } from './mail.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SettingsService } from '../modules/settings/settings.service.js';
import type { StorageService } from '../storage/storage.service.js';
import type { Env } from '../config/env.js';
import { ErrorCode } from '../common/errors/error-codes.js';

const { sendMail, close } = vi.hoisted(() => ({
  sendMail: vi.fn(),
  close: vi.fn(),
}));

vi.mock('nodemailer', () => ({
  default: {
    createTransport: () => ({ sendMail, close }),
  },
}));

const env = {
  MAIL_HOST: 'localhost',
  MAIL_PORT: 1025,
  MAIL_SECURE: false,
  MAIL_USER: undefined,
  MAIL_PASS: undefined,
  MAIL_FROM: 'no-reply@local.test',
} as unknown as Env;

const testParams = { sentAt: '2026-11-29 12:00' };

function service(
  options: { claimCount?: number; autoSchedule?: boolean } = {},
) {
  const create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
    id: 'log1',
    attempts: 0,
    ...data,
  }));
  const update = vi.fn(async () => ({}));
  const updateMany = vi.fn(async () => ({ count: options.claimCount ?? 1 }));
  const findUnique = vi.fn();
  const findMany = vi.fn(async () => []);
  const attachmentFindMany = vi.fn(async () => []);
  const inquirySupplierUpdate = vi.fn(async () => ({}));
  const prisma = {
    mailLog: { create, update, updateMany, findUnique, findMany },
    attachment: { findMany: attachmentFindMany },
    inquirySupplier: { update: inquirySupplierUpdate },
  };
  const settings = {
    getPlatformInfo: vi.fn(async () => ({
      name: '供应商微平台',
      url: 'http://localhost:3000',
    })),
  };
  const storage = {
    absolutePath: vi.fn((key: string) => `/tmp/${key}`),
  };
  const mail = new MailService(
    env,
    prisma as unknown as PrismaService,
    settings as unknown as SettingsService,
    storage as unknown as StorageService,
  );
  const schedule = vi.fn();
  if (!options.autoSchedule) {
    Object.defineProperty(mail, 'schedule', { value: schedule });
  }
  return {
    mail,
    create,
    update,
    updateMany,
    findUnique,
    findMany,
    attachmentFindMany,
    inquirySupplierUpdate,
    storage,
    schedule,
  };
}

function deliver(mail: MailService, logId = 'log1') {
  return (mail as unknown as {
    deliver: (id: string) => Promise<{ status: 'PENDING' | 'SENT' | 'FAILED' }>;
  }).deliver(logId);
}

beforeEach(() => {
  sendMail.mockReset();
  close.mockReset();
});

describe('MailService.send', () => {
  it('没有有效收件人时跳过并返回 null', async () => {
    const { mail, create, schedule } = service();
    await expect(
      mail.send({ templateKey: 'mail.test', to: ['invalid', ' '], params: testParams }),
    ).resolves.toBeNull();
    expect(create).not.toHaveBeenCalled();
    expect(schedule).not.toHaveBeenCalled();
  });

  it('仅持久化模板参数与附件 ID，并调度后台投递', async () => {
    const { mail, create, schedule } = service();
    const result = await mail.send({
      templateKey: 'mail.test',
      to: ['A@local.test', 'a@local.test', 'bad', 'b@local.test'],
      cc: ['c@local.test'],
      params: testParams,
      attachmentIds: ['att1', 'att1'],
      relatedType: 'quote',
      relatedId: 'q1',
    });

    expect(result).toEqual({ id: 'log1', status: 'PENDING' });
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        templateKey: 'mail.test',
        toEmails: 'A@local.test,b@local.test',
        ccEmails: 'c@local.test',
        status: 'PENDING',
        relatedType: 'quote',
        relatedId: 'q1',
        payload: {
          templateKey: 'mail.test',
          params: testParams,
          attachmentIds: ['att1'],
        },
      }),
    });
    const data = create.mock.calls[0]?.[0]?.data as { payload: object };
    expect(data.payload).not.toHaveProperty('html');
    expect(schedule).toHaveBeenCalledWith('log1');
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('SMTP 投递未结束时业务入队已返回 PENDING', async () => {
    const { mail, findUnique } = service({ autoSchedule: true });
    findUnique.mockResolvedValue({
      id: 'log1',
      templateKey: 'mail.test',
      toEmails: 'a@local.test',
      ccEmails: null,
      subject: '测试',
      attempts: 1,
      payload: { templateKey: 'mail.test', params: testParams },
    });
    sendMail.mockReturnValue(new Promise(() => undefined));

    await expect(
      mail.send({
        templateKey: 'mail.test',
        to: ['a@local.test'],
        params: testParams,
      }),
    ).resolves.toEqual({ id: 'log1', status: 'PENDING' });
    await vi.waitFor(() => expect(sendMail).toHaveBeenCalledTimes(1));
  });

  it('模板参数超过大小时拒绝持久化', async () => {
    const { mail, create } = service();
    await expect(
      mail.send({
        templateKey: 'mail.test',
        to: ['a@local.test'],
        params: { sentAt: 'x'.repeat(70 * 1024) },
      }),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
    expect(create).not.toHaveBeenCalled();
  });
});

describe('MailService 投递与重试', () => {
  it('投递成功后更新 SENT 并清理租约', async () => {
    const { mail, findUnique, update } = service();
    findUnique.mockResolvedValue({
      id: 'log1',
      templateKey: 'mail.test',
      toEmails: 'a@local.test',
      ccEmails: 'c@local.test',
      subject: '测试',
      attempts: 1,
      payload: { templateKey: 'mail.test', params: testParams, attachmentIds: [] },
    });
    sendMail.mockResolvedValue({});

    await expect(deliver(mail)).resolves.toEqual({ status: 'SENT' });
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: 'no-reply@local.test',
        to: ['a@local.test'],
        cc: ['c@local.test'],
      }),
    );
    expect(update).toHaveBeenCalledWith({
      where: { id: 'log1' },
      data: expect.objectContaining({
        status: 'SENT',
        lockedAt: null,
        nextAttemptAt: null,
      }),
    });
  });

  it('失败但未达上限时回到 PENDING 并指数退避', async () => {
    const { mail, findUnique, update } = service();
    findUnique.mockResolvedValue({
      id: 'log1',
      templateKey: 'mail.test',
      toEmails: 'a@local.test',
      ccEmails: null,
      subject: '测试',
      attempts: 2,
      payload: { templateKey: 'mail.test', params: testParams },
    });
    sendMail.mockRejectedValue(new Error('smtp down'));

    await expect(deliver(mail)).resolves.toEqual({ status: 'PENDING' });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'log1' },
      data: expect.objectContaining({
        status: 'PENDING',
        error: 'smtp down',
        nextAttemptAt: expect.any(Date),
        lockedAt: null,
      }),
    });
  });

  it('第五次失败后进入 FAILED 并停止自动重试', async () => {
    const { mail, findUnique, update, inquirySupplierUpdate } = service();
    findUnique.mockResolvedValue({
      id: 'log1',
      templateKey: 'mail.test',
      toEmails: 'a@local.test',
      ccEmails: null,
      subject: '测试',
      attempts: 5,
      relatedType: 'inquiry_supplier',
      relatedId: 'invite1',
      payload: { templateKey: 'mail.test', params: testParams },
    });
    sendMail.mockRejectedValue(new Error('timeout'));

    await expect(deliver(mail)).resolves.toEqual({ status: 'FAILED' });
    expect(update).toHaveBeenCalledWith({
      where: { id: 'log1' },
      data: expect.objectContaining({
        status: 'FAILED',
        error: 'timeout',
        nextAttemptAt: null,
      }),
    });
    expect(inquirySupplierUpdate).toHaveBeenCalledWith({
      where: { id: 'invite1' },
      data: expect.objectContaining({ mailStatus: 'FAILED', mailError: 'timeout' }),
    });
  });

  it('未抢到投递租约时不重复调用 SMTP', async () => {
    const { mail, findUnique } = service({ claimCount: 0 });
    findUnique.mockResolvedValue({ status: 'SENT' });
    await expect(deliver(mail)).resolves.toEqual({ status: 'SENT' });
    expect(sendMail).not.toHaveBeenCalled();
  });

  it('重试时重新渲染模板并按 ID 重新读取附件', async () => {
    const { mail, findUnique, attachmentFindMany, storage } = service();
    findUnique.mockResolvedValue({
      id: 'log1',
      status: 'FAILED',
      templateKey: 'mail.test',
      toEmails: 'a@local.test',
      ccEmails: null,
      subject: '旧主题',
      attempts: 1,
      payload: {
        templateKey: 'mail.test',
        params: testParams,
        attachmentIds: ['att1'],
      },
    });
    attachmentFindMany.mockResolvedValue([
      {
        id: 'att1',
        fileName: 'test.pdf',
        mimeType: 'application/pdf',
        storageKey: '2026/11/test.pdf',
      },
    ]);
    sendMail.mockResolvedValue({});

    await expect(mail.retry('log1')).resolves.toEqual({ status: 'SENT' });
    expect(attachmentFindMany).toHaveBeenCalledWith({
      where: { id: { in: ['att1'] } },
      select: {
        id: true,
        fileName: true,
        mimeType: true,
        storageKey: true,
      },
    });
    expect(storage.absolutePath).toHaveBeenCalledWith('2026/11/test.pdf');
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments: [
          {
            filename: 'test.pdf',
            path: '/tmp/2026/11/test.pdf',
            contentType: 'application/pdf',
          },
        ],
      }),
    );
  });

  it('日志不存在时人工重试抛出 NOT_FOUND', async () => {
    const { mail, findUnique } = service();
    findUnique.mockResolvedValueOnce(null);
    await expect(mail.retry('missing')).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
  });

  it('PROCESSING 日志不允许并发人工重试', async () => {
    const { mail, findUnique, update } = service();
    findUnique.mockResolvedValueOnce({ id: 'log1', status: 'PROCESSING' });
    await expect(mail.retry('log1')).rejects.toMatchObject({
      code: ErrorCode.INVALID_STATE,
    });
    expect(update).not.toHaveBeenCalled();
  });

  it('退避间隔指数增长且最多十五分钟', () => {
    expect(mailRetryDelay(1)).toBe(5000);
    expect(mailRetryDelay(2)).toBe(10_000);
    expect(mailRetryDelay(3)).toBe(20_000);
    expect(mailRetryDelay(20)).toBe(15 * 60 * 1000);
  });
});

describe('MailService 账号邮件', () => {
  it('账号创建邮件返回 PENDING 并保存对应登录地址', async () => {
    const { mail, create } = service();
    await expect(
      mail.sendAccountCreated('SUPPLIER', ['s@local.test'], {
        name: '供应商',
        username: 'sup',
        password: 'Init12345',
      }),
    ).resolves.toEqual({ status: 'PENDING' });
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        payload: expect.objectContaining({
          templateKey: 'account.created',
          params: expect.objectContaining({
            loginUrl: 'http://localhost:3000/supplier/login',
            isSupplier: true,
          }),
        }),
      }),
    });
  });

  it('重置密码邮件按角色拼接并编码链接', async () => {
    const { mail, create } = service();
    await mail.sendPasswordReset('SUPPLIER', ['s@local.test'], {
      name: '供应商',
      token: 'a b',
    });
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        payload: expect.objectContaining({
          params: expect.objectContaining({
            resetUrl:
              'http://localhost:3000/supplier/reset-password?token=a%20b',
          }),
        }),
      }),
    });
  });
});
