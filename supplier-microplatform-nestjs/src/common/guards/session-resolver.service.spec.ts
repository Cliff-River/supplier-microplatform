import { describe, expect, it, vi } from 'vitest';
import { SessionResolverService } from './session-resolver.service.js';
import type { InternalAuth, SupplierAuth } from '../../auth/auth.tokens.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { AppException } from '../errors/app.exception.js';
import { ErrorCode } from '../errors/error-codes.js';

const activeInternalUser = {
  id: 'u1',
  name: '管理员',
  email: 'admin@example.com',
  username: 'admin',
  role: 'ADMIN',
  phone: null,
  isActive: true,
  mustChangePassword: false,
  deletedAt: null,
};

const activeSupplierUser = {
  id: 's1',
  name: '张三',
  email: 'supplier@example.com',
  username: 'supplier_a',
  supplierId: 'sup1',
  phone: null,
  title: null,
  isPrimary: true,
  isActive: true,
  mustChangePassword: false,
  deletedAt: null,
};

function setup(options: {
  internalSession?: unknown;
  supplierSession?: unknown;
  internalUser?: unknown;
  supplierUser?: unknown;
  supplierStatus?: string | null;
}) {
  const internalGetSession = vi.fn(
    async () => options.internalSession ?? null,
  );
  const supplierGetSession = vi.fn(
    async () => options.supplierSession ?? null,
  );
  const internalFindUnique = vi.fn(async () =>
    options.internalUser === undefined
      ? activeInternalUser
      : options.internalUser,
  );
  const supplierUserFindUnique = vi.fn(async () =>
    options.supplierUser === undefined
      ? activeSupplierUser
      : options.supplierUser,
  );
  const supplierFindUnique = vi.fn(async () =>
    options.supplierStatus === null
      ? null
      : { status: options.supplierStatus ?? 'ACTIVE' },
  );
  const resolver = new SessionResolverService(
    { api: { getSession: internalGetSession } } as unknown as InternalAuth,
    { api: { getSession: supplierGetSession } } as unknown as SupplierAuth,
    {
      internalUser: { findUnique: internalFindUnique },
      supplierUser: { findUnique: supplierUserFindUnique },
      supplier: { findUnique: supplierFindUnique },
    } as unknown as PrismaService,
  );
  return {
    resolver,
    internalGetSession,
    supplierGetSession,
    internalFindUnique,
    supplierUserFindUnique,
    supplierFindUnique,
  };
}

async function expectError(
  promise: Promise<unknown>,
  code: string,
  status: number,
): Promise<void> {
  try {
    await promise;
    throw new Error('预期请求失败');
  } catch (error) {
    expect(error).toBeInstanceOf(AppException);
    expect((error as AppException).code).toBe(code);
    expect((error as AppException).getStatus()).toBe(status);
  }
}

describe('SessionResolverService 内部会话', () => {
  it('有效会话返回精简用户上下文', async () => {
    const { resolver, internalFindUnique, internalGetSession } = setup({
      internalSession: { user: { id: 'u1' } },
    });
    await expect(
      resolver.resolve('INTERNAL', new Headers()),
    ).resolves.toMatchObject({ kind: 'INTERNAL', id: 'u1', role: 'ADMIN' });
    expect(internalGetSession).toHaveBeenCalledWith({
      headers: expect.any(Headers),
      query: { disableCookieCache: true },
    });
    expect(internalFindUnique).toHaveBeenCalledWith({
      where: { id: 'u1' },
      select: expect.objectContaining({ deletedAt: true, role: true }),
    });
  });

  it.each([
    ['停用', { isActive: false }],
    ['删除', { deletedAt: new Date('2026-01-01') }],
    ['不存在', null],
  ])('%s账号返回 ACCOUNT_DISABLED', async (_label, user) => {
    const { resolver } = setup({
      internalSession: { user: { id: 'u1' } },
      internalUser: user,
    });
    await expectError(
      resolver.resolve('INTERNAL', new Headers()),
      ErrorCode.ACCOUNT_DISABLED,
      403,
    );
  });

  it('未改密返回 PASSWORD_CHANGE_REQUIRED', async () => {
    const { resolver } = setup({
      internalSession: { user: { id: 'u1' } },
      internalUser: { ...activeInternalUser, mustChangePassword: true },
    });
    await expectError(
      resolver.resolve('INTERNAL', new Headers()),
      ErrorCode.PASSWORD_CHANGE_REQUIRED,
      403,
    );
  });
});

describe('SessionResolverService 供应商会话', () => {
  it('有效会话返回 supplierId', async () => {
    const { resolver, supplierFindUnique } = setup({
      supplierSession: { user: { id: 's1' } },
    });
    await expect(
      resolver.resolve('SUPPLIER', new Headers()),
    ).resolves.toMatchObject({ kind: 'SUPPLIER', id: 's1', supplierId: 'sup1' });
    expect(supplierFindUnique).toHaveBeenCalledWith({
      where: { id: 'sup1' },
      select: { status: true },
    });
  });

  it.each([
    ['停用', { isActive: false }],
    ['删除', { deletedAt: new Date('2026-01-01') }],
    ['不存在', null],
  ])('%s账号返回 ACCOUNT_DISABLED', async (_label, user) => {
    const { resolver } = setup({
      supplierSession: { user: { id: 's1' } },
      supplierUser: user,
    });
    await expectError(
      resolver.resolve('SUPPLIER', new Headers()),
      ErrorCode.ACCOUNT_DISABLED,
      403,
    );
  });

  it.each([['DISABLED'], [null]])(
    '供应商状态为 %s 时立即拒绝已有会话',
    async (supplierStatus) => {
      const { resolver } = setup({
        supplierSession: { user: { id: 's1' } },
        supplierStatus,
      });
      await expectError(
        resolver.resolve('SUPPLIER', new Headers()),
        ErrorCode.ACCOUNT_DISABLED,
        403,
      );
    },
  );

  it('未改密返回 PASSWORD_CHANGE_REQUIRED', async () => {
    const { resolver } = setup({
      supplierSession: { user: { id: 's1' } },
      supplierUser: { ...activeSupplierUser, mustChangePassword: true },
    });
    await expectError(
      resolver.resolve('SUPPLIER', new Headers()),
      ErrorCode.PASSWORD_CHANGE_REQUIRED,
      403,
    );
  });
});

describe('SessionResolverService 错端与共用会话', () => {
  it.each([
    ['INTERNAL', 'supplier'],
    ['SUPPLIER', 'internal'],
  ] as const)('%s 接口拒绝另一端会话', async (kind, other) => {
    const { resolver } = setup({
      internalSession: other === 'internal' ? { user: { id: 'u1' } } : null,
      supplierSession: other === 'supplier' ? { user: { id: 's1' } } : null,
    });
    await expectError(
      resolver.resolve(kind, new Headers()),
      ErrorCode.FORBIDDEN,
      403,
    );
  });

  it('无会话返回 401', async () => {
    const { resolver } = setup({});
    await expectError(
      resolver.resolve('ANY', new Headers()),
      ErrorCode.UNAUTHENTICATED,
      401,
    );
  });

  it('共用接口优先使用内部会话', async () => {
    const { resolver, supplierUserFindUnique } = setup({
      internalSession: { user: { id: 'u1' } },
      supplierSession: { user: { id: 's1' } },
    });
    await expect(resolver.resolve('ANY', new Headers())).resolves.toMatchObject({
      kind: 'INTERNAL',
      id: 'u1',
    });
    expect(supplierUserFindUnique).not.toHaveBeenCalled();
  });

  it('共用接口回退到供应商会话', async () => {
    const { resolver } = setup({
      supplierSession: { user: { id: 's1' } },
    });
    await expect(resolver.resolve('ANY', new Headers())).resolves.toMatchObject({
      kind: 'SUPPLIER',
      id: 's1',
    });
  });
});
