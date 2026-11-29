import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AnyAuthGuard } from './any-auth.guard.js';
import { InternalAuthGuard } from './internal-auth.guard.js';
import { SupplierAuthGuard } from './supplier-auth.guard.js';
import type { SessionResolverService } from './session-resolver.service.js';
import type { AuthUser } from '../types/auth-user.js';

function contextWithRequest(): {
  context: ExecutionContext;
  request: Record<string, unknown>;
} {
  const request: Record<string, unknown> = { headers: {} };
  const context = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { context, request };
}

const internalUser: AuthUser = {
  kind: 'INTERNAL',
  id: 'u1',
  name: '管理员',
  email: 'admin@example.com',
  username: 'admin',
  role: 'ADMIN',
  phone: null,
  isActive: true,
  mustChangePassword: false,
};

const supplierUser: AuthUser = {
  kind: 'SUPPLIER',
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
};

describe('认证守卫', () => {
  it.each([
    ['INTERNAL', InternalAuthGuard, internalUser],
    ['SUPPLIER', SupplierAuthGuard, supplierUser],
    ['ANY', AnyAuthGuard, internalUser],
  ] as const)('%s 守卫仅委托解析器并注入用户', async (kind, Guard, user) => {
    const resolve = vi.fn(async () => user);
    const guard = new Guard({ resolve } as unknown as SessionResolverService);
    const { context, request } = contextWithRequest();

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(resolve).toHaveBeenCalledWith(kind, expect.any(Headers));
    expect(request.authUser).toBe(user);
  });
});
