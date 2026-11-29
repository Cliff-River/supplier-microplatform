import { Injectable } from '@nestjs/common';
import type { Request } from 'express';
import type { Prisma, Supplier } from '../../generated/prisma/client.js';
import { AppException } from '../../common/errors/app.exception.js';
import type { InternalAuthUser } from '../../common/types/auth-user.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  CodeService,
  isUniqueConstraintError,
} from '../../common/utils/codes.js';

type DatabaseClient = Prisma.TransactionClient | PrismaService;

export interface SupplierRatingInput {
  inquiryId: string;
  quoteQuality: number;
  responseSpeed: number;
  serviceAttitude: number;
  comment?: string | null;
}

@Injectable()
export class SuppliersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly codes: CodeService,
  ) {}

  /** 当前用户可见的供应商筛选条件 */
  visibleWhere(user: InternalAuthUser): Prisma.SupplierWhereInput {
    if (user.role === 'ADMIN') return {};
    return {
      OR: [
        { visibilityScope: 'ALL' },
        { createdByUserId: user.id },
        { visibilityUsers: { some: { userId: user.id } } },
      ],
    };
  }

  async getVisible(id: string, user: InternalAuthUser): Promise<Supplier> {
    const supplier = await this.prisma.supplier.findFirst({
      where: { id, AND: [this.visibleWhere(user)] },
    });
    if (!supplier) throw AppException.notFound('供应商不存在');
    return supplier;
  }

  canManage(supplier: Supplier, user: InternalAuthUser): boolean {
    return user.role === 'ADMIN' || supplier.createdByUserId === user.id;
  }

  assertManageable(supplier: Supplier, user: InternalAuthUser): void {
    if (!this.canManage(supplier, user)) {
      throw AppException.forbidden('仅管理员或创建者可执行此操作');
    }
  }

  async getManageableSupplier(
    id: string,
    user: InternalAuthUser,
  ): Promise<Supplier> {
    const supplier = await this.prisma.supplier.findUnique({ where: { id } });
    if (!supplier) throw AppException.notFound('供应商不存在');
    this.assertManageable(supplier, user);
    return supplier;
  }

  async generateCode(client: DatabaseClient = this.prisma): Promise<string> {
    return this.codes.next('SUP', client);
  }

  /** 停用供应商时撤销其全部账号会话；账号启用状态保持不变，旧会话不恢复。 */
  async updateWithAccountCascade(
    current: Supplier,
    data: Prisma.SupplierUpdateInput,
    user: InternalAuthUser,
    request?: Request,
  ): Promise<Supplier> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.supplier.update({
        where: { id: current.id },
        data,
      });
      let revokedSessionCount = 0;
      const disabling =
        current.status !== 'DISABLED' && updated.status === 'DISABLED';
      if (disabling) {
        const sessions = await tx.supplierSession.deleteMany({
          where: { user: { supplierId: current.id } },
        });
        revokedSessionCount = sessions.count;
      }
      await tx.auditLog.create({
        data: {
          actorType: 'INTERNAL',
          actorId: user.id,
          actorName: user.name,
          action: 'supplier.updated',
          targetType: 'supplier',
          targetId: current.id,
          summary: `更新供应商 ${updated.name}${
            disabling ? `，撤销 ${revokedSessionCount} 个账号会话` : ''
          }`,
          beforeData: {
            name: current.name,
            status: current.status,
            code: current.code,
          } as never,
          afterData: {
            name: updated.name,
            status: updated.status,
            code: updated.code,
            revokedSessionCount,
          } as never,
          ip: request?.ip ?? null,
          userAgent:
            typeof request?.headers?.['user-agent'] === 'string'
              ? request.headers['user-agent']
              : null,
        },
      });
      return updated;
    });
  }

  /** 评分写入、供应商行锁与聚合更新处于同一事务。 */
  async createRating(
    supplierId: string,
    ratedByUserId: string,
    input: SupplierRatingInput,
  ) {
    const score = Number(
      (
        (input.quoteQuality + input.responseSpeed + input.serviceAttitude) /
        3
      ).toFixed(1),
    );
    try {
      return await this.prisma.$transaction(async (tx) => {
        await tx.$queryRaw`
          SELECT "id" FROM "supplier" WHERE "id" = ${supplierId} FOR UPDATE
        `;
        const rating = await tx.supplierRating.create({
          data: {
            supplierId,
            ratedByUserId,
            inquiryId: input.inquiryId,
            quoteQuality: input.quoteQuality,
            responseSpeed: input.responseSpeed,
            serviceAttitude: input.serviceAttitude,
            score,
            comment: input.comment ?? null,
          },
        });
        await this.recalcRatingInTransaction(supplierId, tx);
        return rating;
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw AppException.invalidState('该询价已评价过此供应商，请勿重复评价');
      }
      throw error;
    }
  }

  /** 供维护任务使用：独立事务中行锁后重算评级汇总。 */
  async recalcRating(supplierId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`
        SELECT "id" FROM "supplier" WHERE "id" = ${supplierId} FOR UPDATE
      `;
      await this.recalcRatingInTransaction(supplierId, tx);
    });
  }

  private async recalcRatingInTransaction(
    supplierId: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const aggregate = await tx.supplierRating.aggregate({
      where: { supplierId },
      _avg: { score: true },
      _count: { _all: true },
    });
    const avg = aggregate._avg.score ?? 0;
    await tx.supplier.update({
      where: { id: supplierId },
      data: {
        ratingAvg: Number(avg.toFixed(1)),
        ratingCount: aggregate._count._all,
      },
    });
  }
}
