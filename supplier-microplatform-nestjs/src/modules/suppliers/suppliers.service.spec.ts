import { describe, expect, it, vi } from 'vitest';
import { SuppliersService } from './suppliers.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { InternalAuthUser } from '../../common/types/auth-user.js';
import { ErrorCode } from '../../common/errors/error-codes.js';

const admin: InternalAuthUser = {
  id: 'u1',
  name: '管理员',
  email: 'a@local.test',
  role: 'ADMIN',
};
const member: InternalAuthUser = { ...admin, id: 'u2', role: 'MEMBER' };

const supplier = {
  id: 'sup1',
  code: 'SUP-1',
  name: '供应商A',
  createdByUserId: 'u2',
  visibilityScope: 'SPECIFIED',
  ratingAvg: 0,
  ratingCount: 0,
};

function service(options: {
  findFirst?: Record<string, unknown> | null;
  findUniqueQueue?: Array<Record<string, unknown> | null>;
} = {}) {
  const findUnique = vi.fn();
  for (const value of options.findUniqueQueue ?? []) {
    findUnique.mockResolvedValueOnce(value);
  }
  const update = vi.fn(
    async ({ data }: { data: Record<string, unknown> }) => ({
      ...supplier,
      ...data,
    }),
  );
  const tx = {
    supplier: { update },
    supplierRating: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: 'rating1',
        ...data,
      })),
      aggregate: vi.fn(async () => ({
        _avg: { score: 4.26 },
        _count: { _all: 3 },
      })),
    },
    supplierUser: { updateMany: vi.fn(async () => ({ count: 2 })) },
    supplierSession: { deleteMany: vi.fn(async () => ({ count: 2 })) },
    auditLog: { create: vi.fn(async () => ({ id: 'audit1' })) },
    $queryRaw: vi.fn(async () => [{ id: 'sup1' }]),
  };
  const prisma = {
    supplier: {
      findFirst: vi.fn(async () => options.findFirst ?? null),
      findUnique,
      update,
    },
    $transaction: vi.fn(async (callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  const codes = { next: vi.fn(async () => 'SUP-20261129-0001') };
  return {
    suppliers: new SuppliersService(prisma as unknown as PrismaService, codes as never),
    prisma,
    tx,
    codes,
  };
}

describe('SuppliersService 可见范围', () => {
  it('管理员可见全部供应商', () => {
    const { suppliers } = service();
    expect(suppliers.visibleWhere(admin)).toEqual({});
  });

  it('普通成员仅可见全部公开/自己创建/被授权供应商', () => {
    const { suppliers } = service();
    expect(suppliers.visibleWhere(member)).toEqual({
      OR: [
        { visibilityScope: 'ALL' },
        { createdByUserId: 'u2' },
        { visibilityUsers: { some: { userId: 'u2' } } },
      ],
    });
  });

  it('不可见供应商返回 NOT_FOUND', async () => {
    const { suppliers } = service({ findFirst: null });
    await expect(suppliers.getVisible('sup1', member)).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
  });

  it('非管理员非创建者不能管理供应商', async () => {
    const { suppliers } = service({ findUniqueQueue: [supplier] });
    await expect(
      suppliers.getManageableSupplier('sup1', { ...member, id: 'u9' }),
    ).rejects.toMatchObject({ code: ErrorCode.FORBIDDEN });
  });

  it('创建者可管理供应商', async () => {
    const { suppliers } = service({ findUniqueQueue: [supplier] });
    await expect(
      suppliers.getManageableSupplier('sup1', member),
    ).resolves.toMatchObject({ id: 'sup1' });
  });
});

describe('SuppliersService 编号与评级', () => {
  it('通过日序列服务生成编号', async () => {
    const { suppliers, prisma, codes } = service();
    await expect(suppliers.generateCode()).resolves.toBe('SUP-20261129-0001');
    expect(codes.next).toHaveBeenCalledWith('SUP', prisma);
  });

  it('重算评级在行锁事务内写入平均分与数量', async () => {
    const { suppliers, prisma, tx } = service();
    await suppliers.recalcRating('sup1');
    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.supplier.update).toHaveBeenCalledWith({
      where: { id: 'sup1' },
      data: { ratingAvg: 4.3, ratingCount: 3 },
    });
  });

  it('无评级记录时平均分为 0', async () => {
    const { suppliers, tx } = service();
    tx.supplierRating.aggregate.mockResolvedValueOnce({
      _avg: { score: null },
      _count: { _all: 0 },
    } as never);
    await suppliers.recalcRating('sup1');
    expect(tx.supplier.update).toHaveBeenCalledWith({
      where: { id: 'sup1' },
      data: { ratingAvg: 0, ratingCount: 0 },
    });
  });

  it('评分创建与聚合更新使用同一事务', async () => {
    const { suppliers, tx } = service();
    await expect(
      suppliers.createRating('sup1', 'u1', {
        inquiryId: 'i1',
        quoteQuality: 5,
        responseSpeed: 4,
        serviceAttitude: 4,
      }),
    ).resolves.toMatchObject({ id: 'rating1', score: 4.3 });
    expect(tx.$queryRaw).toHaveBeenCalledTimes(1);
    expect(tx.supplierRating.create).toHaveBeenCalledTimes(1);
    expect(tx.supplierRating.aggregate).toHaveBeenCalledTimes(1);
    expect(tx.supplier.update).toHaveBeenCalledWith({
      where: { id: 'sup1' },
      data: { ratingAvg: 4.3, ratingCount: 3 },
    });
  });

  it('重复评价返回 INVALID_STATE', async () => {
    const { suppliers, tx } = service();
    tx.supplierRating.create.mockRejectedValueOnce({ code: 'P2002' });
    await expect(
      suppliers.createRating('sup1', 'u1', {
        inquiryId: 'i1',
        quoteQuality: 5,
        responseSpeed: 5,
        serviceAttitude: 5,
      }),
    ).rejects.toMatchObject({ code: ErrorCode.INVALID_STATE });
    expect(tx.supplier.update).not.toHaveBeenCalled();
  });
});

describe('SuppliersService 停用与启用', () => {
  it('停用仅删除全部账号会话并写审计，不修改账号启用状态', async () => {
    const { suppliers, tx } = service();
    await suppliers.updateWithAccountCascade(
      { ...supplier, status: 'ACTIVE' } as never,
      { status: 'DISABLED' },
      admin,
    );

    expect(tx.supplierUser.updateMany).not.toHaveBeenCalled();
    expect(tx.supplierSession.deleteMany).toHaveBeenCalledWith({
      where: { user: { supplierId: 'sup1' } },
    });
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        action: 'supplier.updated',
        afterData: expect.objectContaining({
          status: 'DISABLED',
          revokedSessionCount: 2,
        }),
      }),
    });
    const audit = tx.auditLog.create.mock.calls[0]?.[0]?.data as {
      afterData: Record<string, unknown>;
    };
    expect(audit.afterData).not.toHaveProperty('affectedAccountCount');
  });

  it('重新启用不删除或恢复会话，也不修改账号启用状态', async () => {
    const { suppliers, tx } = service();
    await suppliers.updateWithAccountCascade(
      { ...supplier, status: 'DISABLED' } as never,
      { status: 'ACTIVE' },
      admin,
    );

    expect(tx.supplierSession.deleteMany).not.toHaveBeenCalled();
    expect(tx.supplierUser.updateMany).not.toHaveBeenCalled();
    expect(tx.auditLog.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        afterData: expect.objectContaining({
          status: 'ACTIVE',
          revokedSessionCount: 0,
        }),
      }),
    });
  });
});
