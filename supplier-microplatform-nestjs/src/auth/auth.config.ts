import { betterAuth } from 'better-auth';
import { APIError, createAuthMiddleware } from 'better-auth/api';
import { prismaAdapter } from 'better-auth/adapters/prisma';
import { username } from 'better-auth/plugins';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { MailService } from '../mail/mail.service.js';
import { env } from '../config/env.js';

const trustedOrigins = [env.APP_URL, `http://localhost:${env.PORT}`];
const LOGIN_PATHS = new Set(['/sign-in/username', '/sign-in/email']);

function sessionOptions(modelName: string) {
  return {
    modelName,
    expiresIn: 8 * 60 * 60,
    updateAge: 60 * 60,
    freshAge: 15 * 60,
    cookieCache: {
      enabled: true,
      maxAge: 60,
      strategy: 'compact' as const,
    },
  };
}

function authAuditHooks(kind: 'INTERNAL' | 'SUPPLIER', prisma: PrismaService) {
  return {
    after: createAuthMiddleware(async (ctx) => {
      if (!LOGIN_PATHS.has(ctx.path)) return;
      if (!(ctx.context.returned instanceof APIError)) return;
      const body = ctx.body as { username?: unknown; email?: unknown };
      const identifier = [body?.username, body?.email].find(
        (value): value is string => typeof value === 'string',
      );
      const forwardedFor = ctx.headers?.get('x-forwarded-for');
      const requestId = ctx.headers?.get('x-request-id') ?? 'unknown';
      const prefix = kind === 'INTERNAL' ? 'internal_user' : 'supplier_user';
      try {
        await prisma.auditLog.create({
          data: {
            actorType: 'SYSTEM',
            actorId: null,
            actorName: null,
            action: `${prefix}.login_failed`,
            targetType: 'auth_request',
            targetId: requestId,
            summary:
              kind === 'INTERNAL' ? '内部账号登录失败' : '供应商账号登录失败',
            afterData: {
              identifier: identifier?.trim().slice(0, 254) || null,
              status: ctx.context.returned.statusCode,
            },
            ip:
              forwardedFor?.split(',')[0]?.trim() ??
              ctx.headers?.get('x-real-ip') ??
              null,
            userAgent: ctx.headers?.get('user-agent') ?? null,
          },
        });
      } catch (error) {
        ctx.context.logger.error(
          '登录失败审计写入失败',
          error instanceof Error ? error.message : String(error),
        );
      }
    }),
  };
}

function baseOptions(basePath: string) {
  return {
    appName: '供应商微平台',
    baseURL: env.APP_URL,
    basePath,
    trustedOrigins,
    rateLimit: {
      enabled: true,
      storage: 'database' as const,
      window: 60,
      max: 30,
      customRules: {
        '/sign-in/username': { window: 60, max: 10 },
        '/request-password-reset': { window: 60, max: 10 },
        '/reset-password': { window: 60, max: 10 },
        '/change-password': { window: 60, max: 10 },
      },
    },
  };
}

export function createInternalAuth(prisma: PrismaService, mail: MailService) {
  return betterAuth({
    ...baseOptions('/api/auth/internal'),
    secret: env.INTERNAL_AUTH_SECRET,
    database: prismaAdapter(prisma as never, { provider: 'postgresql' }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 256,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 1800,
      sendResetPassword: async ({ user, token }) => {
        await mail.sendPasswordReset('INTERNAL', [user.email], {
          name: user.name,
          token,
        });
      },
      onPasswordReset: async ({ user }) => {
        await prisma.internalUser.update({
          where: { id: user.id },
          data: { mustChangePassword: false },
        });
        await prisma.auditLog.create({
          data: {
            actorType: 'SYSTEM',
            actorId: null,
            actorName: '系统',
            action: 'internal_user.password_reset_completed',
            targetType: 'internal_user',
            targetId: user.id,
            summary: '内部用户完成密码重置',
          },
        });
      },
    },
    user: {
      modelName: 'internalUser',
      additionalFields: {
        role: {
          type: 'string',
          required: false,
          input: false,
          defaultValue: 'MEMBER',
        },
        phone: { type: 'string', required: false, input: false },
        isActive: {
          type: 'boolean',
          required: false,
          input: false,
          defaultValue: true,
        },
        mustChangePassword: {
          type: 'boolean',
          required: false,
          input: false,
          defaultValue: true,
        },
        deletedAt: { type: 'date', required: false, input: false },
      },
    },
    session: sessionOptions('internalSession'),
    account: { modelName: 'internalAccount' },
    verification: { modelName: 'internalVerification' },
    plugins: [username({ minUsernameLength: 3, maxUsernameLength: 30 })],
    advanced: {
      useSecureCookies: env.NODE_ENV === 'production',
      ipAddress: {
        ipAddressHeaders: ['x-forwarded-for', 'x-real-ip'],
      },
      cookiePrefix: 'internal',
    },
    hooks: authAuditHooks('INTERNAL', prisma),
    databaseHooks: {
      session: {
        create: {
          before: async (session: { userId?: string }) => {
            if (!session.userId) return;
            const user = await prisma.internalUser.findUnique({
              where: { id: session.userId },
              select: { isActive: true, deletedAt: true },
            });
            if (!user || !user.isActive || user.deletedAt) {
              throw new APIError('FORBIDDEN', {
                message: '账号已停用，请联系管理员',
              });
            }
          },
          after: async (session, context) => {
            if (!context || !LOGIN_PATHS.has(context.path)) return;
            await prisma.auditLog.create({
              data: {
                actorType: 'INTERNAL',
                actorId: session.userId,
                actorName: null,
                action: 'internal_user.login_succeeded',
                targetType: 'internal_session',
                targetId: session.id,
                summary: '内部账号登录成功',
                ip: session.ipAddress ?? null,
                userAgent: session.userAgent ?? null,
              },
            });
          },
        },
        delete: {
          before: async (session, context) => {
            if (context?.path !== '/sign-out') return;
            await prisma.auditLog.create({
              data: {
                actorType: 'INTERNAL',
                actorId: session.userId,
                actorName: null,
                action: 'internal_user.logout',
                targetType: 'internal_session',
                targetId: session.id,
                summary: '内部账号退出登录',
                ip: session.ipAddress ?? null,
                userAgent: session.userAgent ?? null,
              },
            });
          },
        },
      },
      account: {
        update: {
          after: async (account: { userId?: string; password?: string | null }) => {
            if (account.password && account.userId) {
              await prisma.internalUser.updateMany({
                where: { id: account.userId },
                data: { mustChangePassword: false },
              });
            }
          },
        },
      },
    },
  });
}

export function createSupplierAuth(prisma: PrismaService, mail: MailService) {
  return betterAuth({
    ...baseOptions('/api/auth/supplier'),
    secret: env.SUPPLIER_AUTH_SECRET,
    database: prismaAdapter(prisma as never, { provider: 'postgresql' }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 12,
      maxPasswordLength: 256,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: 1800,
      sendResetPassword: async ({ user, token }) => {
        await mail.sendPasswordReset('SUPPLIER', [user.email], {
          name: user.name,
          token,
        });
      },
      onPasswordReset: async ({ user }) => {
        await prisma.supplierUser.update({
          where: { id: user.id },
          data: { mustChangePassword: false },
        });
        await prisma.auditLog.create({
          data: {
            actorType: 'SYSTEM',
            actorId: null,
            actorName: '系统',
            action: 'supplier_user.password_reset_completed',
            targetType: 'supplier_user',
            targetId: user.id,
            summary: '供应商账号完成密码重置',
          },
        });
      },
    },
    user: {
      modelName: 'supplierUser',
      additionalFields: {
        supplierId: { type: 'string', required: false, input: true },
        phone: { type: 'string', required: false, input: false },
        title: { type: 'string', required: false, input: false },
        isPrimary: {
          type: 'boolean',
          required: false,
          input: false,
          defaultValue: false,
        },
        isActive: {
          type: 'boolean',
          required: false,
          input: false,
          defaultValue: true,
        },
        mustChangePassword: {
          type: 'boolean',
          required: false,
          input: false,
          defaultValue: true,
        },
        deletedAt: { type: 'date', required: false, input: false },
      },
    },
    session: sessionOptions('supplierSession'),
    account: { modelName: 'supplierAccount' },
    verification: { modelName: 'supplierVerification' },
    plugins: [username({ minUsernameLength: 3, maxUsernameLength: 30 })],
    advanced: {
      useSecureCookies: env.NODE_ENV === 'production',
      ipAddress: {
        ipAddressHeaders: ['x-forwarded-for', 'x-real-ip'],
      },
      cookiePrefix: 'supplier',
    },
    hooks: authAuditHooks('SUPPLIER', prisma),
    databaseHooks: {
      session: {
        create: {
          before: async (session: { userId?: string }) => {
            if (!session.userId) return;
            const user = await prisma.supplierUser.findUnique({
              where: { id: session.userId },
              select: {
                supplierId: true,
                isActive: true,
                deletedAt: true,
              },
            });
            if (!user || !user.isActive || user.deletedAt) {
              throw new APIError('FORBIDDEN', {
                message: '账号已停用，请联系采购方管理员',
              });
            }
            const supplier = await prisma.supplier.findUnique({
              where: { id: user.supplierId },
              select: { status: true },
            });
            if (supplier?.status !== 'ACTIVE') {
              throw new APIError('FORBIDDEN', {
                message: '供应商已停用，请联系采购方管理员',
              });
            }
          },
          after: async (session, context) => {
            if (!context || !LOGIN_PATHS.has(context.path)) return;
            await prisma.auditLog.create({
              data: {
                actorType: 'SUPPLIER',
                actorId: session.userId,
                actorName: null,
                action: 'supplier_user.login_succeeded',
                targetType: 'supplier_session',
                targetId: session.id,
                summary: '供应商账号登录成功',
                ip: session.ipAddress ?? null,
                userAgent: session.userAgent ?? null,
              },
            });
          },
        },
        delete: {
          before: async (session, context) => {
            if (context?.path !== '/sign-out') return;
            await prisma.auditLog.create({
              data: {
                actorType: 'SUPPLIER',
                actorId: session.userId,
                actorName: null,
                action: 'supplier_user.logout',
                targetType: 'supplier_session',
                targetId: session.id,
                summary: '供应商账号退出登录',
                ip: session.ipAddress ?? null,
                userAgent: session.userAgent ?? null,
              },
            });
          },
        },
      },
      account: {
        update: {
          after: async (account: { userId?: string; password?: string | null }) => {
            if (account.password && account.userId) {
              await prisma.supplierUser.updateMany({
                where: { id: account.userId },
                data: { mustChangePassword: false },
              });
            }
          },
        },
      },
    },
  });
}
