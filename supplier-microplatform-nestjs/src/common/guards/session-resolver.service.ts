import { Inject, Injectable } from '@nestjs/common';
import {
  INTERNAL_AUTH,
  SUPPLIER_AUTH,
  type InternalAuth,
  type SupplierAuth,
} from '../../auth/auth.tokens.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { AppException } from '../errors/app.exception.js';
import { ErrorCode } from '../errors/error-codes.js';
import type {
  AuthUser,
  InternalAuthUser,
  SupplierAuthUser,
} from '../types/auth-user.js';

export type SessionKind = 'INTERNAL' | 'SUPPLIER' | 'ANY';

@Injectable()
export class SessionResolverService {
  constructor(
    @Inject(INTERNAL_AUTH) private readonly internalAuth: InternalAuth,
    @Inject(SUPPLIER_AUTH) private readonly supplierAuth: SupplierAuth,
    private readonly prisma: PrismaService,
  ) {}

  resolve(kind: 'INTERNAL', headers: Headers): Promise<InternalAuthUser>;
  resolve(kind: 'SUPPLIER', headers: Headers): Promise<SupplierAuthUser>;
  resolve(kind: 'ANY', headers: Headers): Promise<AuthUser>;
  async resolve(kind: SessionKind, headers: Headers): Promise<AuthUser> {
    if (kind === 'ANY') {
      const internalSession = await this.internalAuth.api.getSession({
        headers,
        query: { disableCookieCache: true },
      });
      if (internalSession?.user) {
        return this.loadInternalUser(internalSession.user.id);
      }
      const supplierSession = await this.supplierAuth.api.getSession({
        headers,
        query: { disableCookieCache: true },
      });
      if (!supplierSession?.user) {
        throw AppException.unauthenticated();
      }
      return this.loadSupplierUser(supplierSession.user.id);
    }

    const isInternal = kind === 'INTERNAL';
    const auth = isInternal ? this.internalAuth : this.supplierAuth;
    const otherAuth = isInternal ? this.supplierAuth : this.internalAuth;
    const session = await auth.api.getSession({
      headers,
      query: { disableCookieCache: true },
    });
    if (!session?.user) {
      const otherSession = await otherAuth.api.getSession({
        headers,
        query: { disableCookieCache: true },
      });
      if (otherSession?.user) {
        throw AppException.forbidden(
          isInternal ? '请使用内部账号登录' : '请使用供应商账号登录',
        );
      }
      throw AppException.unauthenticated();
    }

    return isInternal
      ? this.loadInternalUser(session.user.id)
      : this.loadSupplierUser(session.user.id);
  }

  private async loadInternalUser(userId: string): Promise<InternalAuthUser> {
    const user = await this.prisma.internalUser.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        username: true,
        role: true,
        phone: true,
        isActive: true,
        mustChangePassword: true,
        deletedAt: true,
      },
    });
    if (!user || !user.isActive || user.deletedAt) {
      throw new AppException(
        ErrorCode.ACCOUNT_DISABLED,
        '账号已停用，请联系管理员',
        403,
      );
    }
    if (user.mustChangePassword) {
      throw new AppException(
        ErrorCode.PASSWORD_CHANGE_REQUIRED,
        '首次登录请先修改密码',
        403,
      );
    }
    return {
      kind: 'INTERNAL',
      id: user.id,
      name: user.name,
      email: user.email,
      username: user.username,
      role: user.role,
      phone: user.phone,
      isActive: user.isActive,
      mustChangePassword: user.mustChangePassword,
    };
  }

  private async loadSupplierUser(userId: string): Promise<SupplierAuthUser> {
    const user = await this.prisma.supplierUser.findUnique({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        email: true,
        username: true,
        supplierId: true,
        phone: true,
        title: true,
        isPrimary: true,
        isActive: true,
        mustChangePassword: true,
        deletedAt: true,
      },
    });
    if (!user || !user.isActive || user.deletedAt) {
      throw new AppException(
        ErrorCode.ACCOUNT_DISABLED,
        '账号已停用，请联系采购方',
        403,
      );
    }
    const supplier = await this.prisma.supplier.findUnique({
      where: { id: user.supplierId },
      select: { status: true },
    });
    if (supplier?.status !== 'ACTIVE') {
      throw new AppException(
        ErrorCode.ACCOUNT_DISABLED,
        '供应商已停用，请联系采购方',
        403,
      );
    }
    if (user.mustChangePassword) {
      throw new AppException(
        ErrorCode.PASSWORD_CHANGE_REQUIRED,
        '首次登录请先修改密码',
        403,
      );
    }
    return {
      kind: 'SUPPLIER',
      id: user.id,
      name: user.name,
      email: user.email,
      username: user.username,
      supplierId: user.supplierId,
      phone: user.phone,
      title: user.title,
      isPrimary: user.isPrimary,
      isActive: user.isActive,
      mustChangePassword: user.mustChangePassword,
    };
  }
}
