import { describe, expect, it, vi } from 'vitest';
import {
  AccountService,
  generateInitialPassword,
} from './account.service.js';
import type { InternalAuth, SupplierAuth } from './auth.tokens.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { MailService } from '../mail/mail.service.js';
import type { AuditService } from '../common/audit/audit.service.js';
import { ErrorCode } from '../common/errors/error-codes.js';

vi.mock('../config/env.js', () => ({
  ENV: Symbol('APP_ENV'),
  env: { APP_URL: 'http://localhost:3000' },
}));

function service() {
  const calls: string[] = [];
  const internalRequest = vi.fn(async () => {
    calls.push('internal-request');
  });
  const supplierRequest = vi.fn(async () => {
    calls.push('supplier-request');
  });
  const internalDelete = vi.fn(async () => {
    calls.push('internal-revoke');
    return { count: 2 };
  });
  const supplierDelete = vi.fn(async () => {
    calls.push('supplier-revoke');
    return { count: 2 };
  });
  const accounts = new AccountService(
    {
      api: { requestPasswordReset: internalRequest },
    } as unknown as InternalAuth,
    {
      api: { requestPasswordReset: supplierRequest },
    } as unknown as SupplierAuth,
    {
      internalSession: { deleteMany: internalDelete },
      supplierSession: { deleteMany: supplierDelete },
    } as unknown as PrismaService,
    {} as MailService,
    {} as AuditService,
  );

  return {
    accounts,
    calls,
    internalRequest,
    supplierRequest,
    internalDelete,
    supplierDelete,
  };
}

describe('generateInitialPassword', () => {
  it('默认生成 16 个无歧义字符', () => {
    const alphabet =
      /^[ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789]+$/;
    for (let index = 0; index < 20; index += 1) {
      const password = generateInitialPassword();
      expect(password).toHaveLength(16);
      expect(password).toMatch(alphabet);
    }
  });

  it('按指定长度生成密码', () => {
    expect(generateInitialPassword(24)).toHaveLength(24);
  });
});

describe('AccountService 密码重置', () => {
  it('管理员重置内部用户密码前先撤销其会话', async () => {
    const { accounts, calls, internalRequest, internalDelete } = service();

    await accounts.requestInternalReset('internal@local.test', 'u1');

    expect(internalDelete).toHaveBeenCalledWith({ where: { userId: 'u1' } });
    expect(internalRequest).toHaveBeenCalledWith({
      body: {
        email: 'internal@local.test',
        redirectTo: 'http://localhost:3000/reset-password',
      },
    });
    expect(calls).toEqual(['internal-revoke', 'internal-request']);
  });

  it('管理员重置供应商账号密码前先撤销其会话', async () => {
    const { accounts, calls, supplierRequest, supplierDelete } = service();

    await accounts.requestSupplierReset('supplier@local.test', 's1');

    expect(supplierDelete).toHaveBeenCalledWith({ where: { userId: 's1' } });
    expect(supplierRequest).toHaveBeenCalledWith({
      body: {
        email: 'supplier@local.test',
        redirectTo: 'http://localhost:3000/supplier/reset-password',
      },
    });
    expect(calls).toEqual(['supplier-revoke', 'supplier-request']);
  });

  it('公开找回密码不撤销其他用户会话', async () => {
    const { accounts, calls, internalDelete, supplierDelete } = service();

    await accounts.requestInternalReset('internal@local.test');
    await accounts.requestSupplierReset('supplier@local.test');

    expect(internalDelete).not.toHaveBeenCalled();
    expect(supplierDelete).not.toHaveBeenCalled();
    expect(calls).toEqual(['internal-request', 'supplier-request']);
  });
});

const actor = {
  kind: 'INTERNAL',
  id: 'admin1',
  name: '管理员',
  email: 'admin@local.test',
  username: 'admin',
  role: 'ADMIN',
  phone: null,
  isActive: true,
  mustChangePassword: false,
} as const;

describe('AccountService 账号创建', () => {
  it('补充字段失败时补偿删除内部认证数据并保留原始错误', async () => {
    const originalError = new Error('update failed');
    const tx = {
      internalAccount: { deleteMany: vi.fn(async () => ({ count: 1 })) },
      internalSession: { deleteMany: vi.fn(async () => ({ count: 1 })) },
      internalUser: { deleteMany: vi.fn(async () => ({ count: 1 })) },
    };
    const transaction = vi.fn(async (callback) => callback(tx));
    const mail = { sendAccountCreated: vi.fn() };
    const audit = { record: vi.fn() };
    const accounts = new AccountService(
      {
        api: {
          signUpEmail: vi.fn(async () => ({ user: { id: 'u1' } })),
        },
      } as unknown as InternalAuth,
      {} as SupplierAuth,
      {
        internalUser: {
          findFirst: vi.fn(async () => null),
          update: vi.fn(async () => Promise.reject(originalError)),
        },
        $transaction: transaction,
      } as unknown as PrismaService,
      mail as unknown as MailService,
      audit as unknown as AuditService,
    );

    await expect(
      accounts.createInternalUser(
        {
          name: ' 张三 ',
          email: ' USER@EXAMPLE.COM ',
          username: ' User_Name ',
          role: 'MEMBER',
        },
        actor,
      ),
    ).rejects.toBe(originalError);
    expect(transaction).toHaveBeenCalledOnce();
    expect(tx.internalAccount.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1' },
    });
    expect(tx.internalSession.deleteMany).toHaveBeenCalledWith({
      where: { userId: 'u1' },
    });
    expect(tx.internalUser.deleteMany).toHaveBeenCalledWith({
      where: { id: 'u1' },
    });
    expect(mail.sendAccountCreated).not.toHaveBeenCalled();
    expect(audit.record).not.toHaveBeenCalled();
  });

  it('内部账号规范化且响应与邮件共享同一份初始密码', async () => {
    const signUpEmail = vi.fn(async () => ({ user: { id: 'u1' } }));
    const sendAccountCreated = vi.fn(async () => ({ status: 'PENDING' }));
    const update = vi.fn(async () => ({}));
    const accounts = new AccountService(
      { api: { signUpEmail } } as unknown as InternalAuth,
      {} as SupplierAuth,
      {
        internalUser: { findFirst: vi.fn(async () => null), update },
      } as unknown as PrismaService,
      { sendAccountCreated } as unknown as MailService,
      { record: vi.fn(async () => undefined) } as unknown as AuditService,
    );

    const result = await accounts.createInternalUser(
      {
        name: ' 张三 ',
        email: ' USER@EXAMPLE.COM ',
        username: ' User_Name ',
        role: 'MEMBER',
      },
      actor,
    );

    const signUpBody = signUpEmail.mock.calls[0][0].body as Record<
      string,
      unknown
    >;
    expect(signUpBody).toMatchObject({
      name: '张三',
      email: 'user@example.com',
      username: 'user_name',
      displayUsername: 'user_name',
      password: result.initialPassword,
    });
    expect(sendAccountCreated).toHaveBeenCalledWith(
      'INTERNAL',
      ['user@example.com'],
      {
        name: '张三',
        username: 'user_name',
        password: result.initialPassword,
      },
    );
    expect(result.initialPassword).toHaveLength(16);
  });

  it.each([
    ['USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL', ErrorCode.DUPLICATE_EMAIL],
    ['USERNAME_IS_ALREADY_TAKEN', ErrorCode.DUPLICATE_USERNAME],
  ])('Better Auth 唯一冲突 %s 映射为 409', async (authCode, errorCode) => {
    const accounts = new AccountService(
      {
        api: {
          signUpEmail: vi.fn(async () => Promise.reject({ code: authCode })),
        },
      } as unknown as InternalAuth,
      {} as SupplierAuth,
      {
        internalUser: { findFirst: vi.fn(async () => null) },
      } as unknown as PrismaService,
      {} as MailService,
      {} as AuditService,
    );

    const promise = accounts.createInternalUser(
      {
        name: '张三',
        email: 'user@example.com',
        username: 'user_name',
        role: 'MEMBER',
      },
      actor,
    );
    await expect(promise).rejects.toMatchObject({
      code: errorCode,
      status: 409,
    });
  });

  it('供应商补充字段失败时补偿删除供应商认证数据', async () => {
    const tx = {
      supplierAccount: { deleteMany: vi.fn(async () => ({ count: 1 })) },
      supplierSession: { deleteMany: vi.fn(async () => ({ count: 1 })) },
      supplierUser: { deleteMany: vi.fn(async () => ({ count: 1 })) },
    };
    const transaction = vi.fn(async (callback) => callback(tx));
    const accounts = new AccountService(
      {} as InternalAuth,
      {
        api: {
          signUpEmail: vi.fn(async () => ({ user: { id: 's1' } })),
        },
      } as unknown as SupplierAuth,
      {
        supplier: {
          findUnique: vi.fn(async () => ({
            name: '供应商',
            status: 'ACTIVE',
          })),
        },
        supplierUser: {
          findFirst: vi.fn(async () => null),
          update: vi.fn(async () => Promise.reject(new Error('bind failed'))),
        },
        $transaction: transaction,
      } as unknown as PrismaService,
      {} as MailService,
      {} as AuditService,
    );

    await expect(
      accounts.createSupplierUser(
        'sup1',
        { name: '李四', email: 's@example.com', username: 'supplier_s' },
        actor,
      ),
    ).rejects.toThrow('bind failed');
    expect(tx.supplierAccount.deleteMany).toHaveBeenCalledWith({
      where: { userId: 's1' },
    });
    expect(tx.supplierSession.deleteMany).toHaveBeenCalledWith({
      where: { userId: 's1' },
    });
    expect(tx.supplierUser.deleteMany).toHaveBeenCalledWith({
      where: { id: 's1' },
    });
  });
});
