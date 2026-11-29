import { describe, expect, it, vi } from 'vitest';
import { APIError } from 'better-auth/api';
import { createInternalAuth, createSupplierAuth } from './auth.config.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { MailService } from '../mail/mail.service.js';

vi.mock('../config/env.js', () => ({
  ENV: Symbol('APP_ENV'),
  env: {
    APP_URL: 'http://localhost:3000',
    PORT: 3100,
    NODE_ENV: 'production',
    INTERNAL_AUTH_SECRET: 'internal-secret-0123456789-0123456789',
    SUPPLIER_AUTH_SECRET: 'supplier-secret-0123456789-0123456789',
  },
}));

type SessionHook = (
  session: Record<string, unknown>,
  context: { path: string } | null,
) => Promise<unknown>;

type AuthAfterHook = (context: {
  path: string;
  body: Record<string, unknown>;
  headers: Headers;
  context: {
    returned: unknown;
    logger: { error: (...args: unknown[]) => void };
  };
}) => Promise<unknown>;

function sessionHooks(auth: unknown): {
  beforeCreate: SessionHook;
  afterCreate: SessionHook;
  beforeDelete: SessionHook;
} {
  const options = (auth as { options: Record<string, unknown> }).options as {
    databaseHooks: {
      session: {
        create: { before: SessionHook; after: SessionHook };
        delete: { before: SessionHook };
      };
    };
  };
  return {
    beforeCreate: options.databaseHooks.session.create.before,
    afterCreate: options.databaseHooks.session.create.after,
    beforeDelete: options.databaseHooks.session.delete.before,
  };
}

describe('Better Auth 会话配置', () => {
  it.each([createInternalAuth, createSupplierAuth])(
    '统一有效期、新鲜窗口与 Cookie 缓存',
    (createAuth) => {
      const auth = createAuth({} as PrismaService, {} as MailService);
      expect(auth.options.session).toMatchObject({
        expiresIn: 28_800,
        updateAge: 3600,
        freshAge: 900,
        cookieCache: { enabled: true, maxAge: 60, strategy: 'compact' },
      });
      expect(auth.options.advanced).toMatchObject({
        useSecureCookies: true,
      });
    },
  );

  it('停用企业的供应商账号不能建立会话', async () => {
    const auth = createSupplierAuth(
      {
        supplierUser: {
          findUnique: vi.fn(async () => ({
            supplierId: 'sup1',
            isActive: true,
            deletedAt: null,
          })),
        },
        supplier: {
          findUnique: vi.fn(async () => ({ status: 'DISABLED' })),
        },
      } as unknown as PrismaService,
      {} as MailService,
    );

    await expect(
      sessionHooks(auth).beforeCreate({ userId: 's1' }, null),
    ).rejects.toMatchObject({ status: 'FORBIDDEN' });
  });

  it('登录成功审计记录账号、IP 与 UA，不包含密码或令牌', async () => {
    const create = vi.fn(async () => ({}));
    const auth = createInternalAuth(
      { auditLog: { create } } as unknown as PrismaService,
      {} as MailService,
    );
    await sessionHooks(auth).afterCreate(
      {
        id: 'session1',
        userId: 'u1',
        ipAddress: '127.0.0.1',
        userAgent: 'Vitest',
      },
      { path: '/sign-in/username' },
    );

    expect(create).toHaveBeenCalledWith({
      data: {
        actorType: 'INTERNAL',
        actorId: 'u1',
        actorName: null,
        action: 'internal_user.login_succeeded',
        targetType: 'internal_session',
        targetId: 'session1',
        summary: '内部账号登录成功',
        ip: '127.0.0.1',
        userAgent: 'Vitest',
      },
    });
    expect(JSON.stringify(create.mock.calls[0][0])).not.toMatch(
      /password|token/i,
    );
  });

  it('改密产生的新会话不重复记为登录', async () => {
    const create = vi.fn(async () => ({}));
    const auth = createSupplierAuth(
      { auditLog: { create } } as unknown as PrismaService,
      {} as MailService,
    );
    await sessionHooks(auth).afterCreate(
      { id: 'session2', userId: 's1' },
      { path: '/change-password' },
    );
    expect(create).not.toHaveBeenCalled();
  });

  it('主动登出写审计', async () => {
    const create = vi.fn(async () => ({}));
    const auth = createSupplierAuth(
      { auditLog: { create } } as unknown as PrismaService,
      {} as MailService,
    );
    await sessionHooks(auth).beforeDelete(
      { id: 'session3', userId: 's1' },
      { path: '/sign-out' },
    );
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'supplier_user.logout',
        actorId: 's1',
        targetId: 'session3',
      }),
    });
  });

  it('登录失败审计只保留尝试账号与结果，不记录密码', async () => {
    const create = vi.fn(async () => ({}));
    const auth = createInternalAuth(
      { auditLog: { create } } as unknown as PrismaService,
      {} as MailService,
    );
    const after = (auth.options.hooks as unknown as { after: AuthAfterHook })
      .after;
    await after({
      path: '/sign-in/username',
      body: { username: ' Attempt_User ', password: 'do-not-log-this' },
      headers: new Headers({
        'x-request-id': 'req-login-1',
        'x-real-ip': '127.0.0.1',
        'user-agent': 'Vitest',
      }),
      context: {
        returned: new APIError('UNAUTHORIZED', { message: 'Invalid credentials' }),
        logger: { error: vi.fn() },
      },
    });

    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'internal_user.login_failed',
        targetId: 'req-login-1',
        afterData: { identifier: 'Attempt_User', status: 401 },
        ip: '127.0.0.1',
        userAgent: 'Vitest',
      }),
    });
    expect(JSON.stringify(create.mock.calls[0][0])).not.toContain(
      'do-not-log-this',
    );
  });
});
