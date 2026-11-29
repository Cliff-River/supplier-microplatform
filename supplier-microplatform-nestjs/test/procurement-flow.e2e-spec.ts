import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { PrismaPg } from '@prisma/adapter-pg';
import { toNodeHandler } from 'better-auth/node';
import express from 'express';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import {
  INTERNAL_AUTH,
  SUPPLIER_AUTH,
  type InternalAuth,
  type SupplierAuth,
} from '../src/auth/auth.tokens.js';
import { AllExceptionsFilter } from '../src/common/filters/all-exceptions.filter.js';
import { ResponseEnvelopeInterceptor } from '../src/common/interceptors/response-envelope.interceptor.js';
import { env } from '../src/config/env.js';
import { Prisma, PrismaClient } from '../src/generated/prisma/client.js';

const suffix = `${Date.now().toString(36)}${randomUUID().replaceAll('-', '').slice(0, 10)}`;
const adminUsername = `e2e_admin_${suffix}`;
const adminEmail = `${adminUsername}@example.test`;
const adminPassword = `E2e9!${suffix}Admin`;
const internalUsername = `e2e_i_${suffix}`;
const internalEmail = `${internalUsername}@example.test`;
const supplierUsername = `e2e_s_${suffix}`;
const supplierEmail = `${supplierUsername}@example.test`;
const projectCode = `E2E_P_${suffix.toUpperCase()}`;
const supplierCode = `E2E_S_${suffix.toUpperCase()}`;
const internalNewPassword = `E2e9!${suffix}Internal`;
const supplierNewPassword = `E2e9!${suffix}Supplier`;
const quantity = 12.5;
const unitPrice = 37.2;

let adminSessionToken: string | null = null;

const cleanupPrisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
});

function unwrap<T>(response: request.Response, expectedStatus = 200): T {
  expect(response.status).toBe(expectedStatus);
  expect(response.body).toMatchObject({ success: true });
  return (response.body as { data: T }).data;
}

function expectBusinessError(
  response: request.Response,
  expectedStatus: number,
  expectedCode: string,
): void {
  expect(response.status).toBe(expectedStatus);
  expect(response.body).toMatchObject({
    success: false,
    error: { code: expectedCode },
  });
  expect(response.body.requestId).toEqual(expect.any(String));
}

async function cleanupTestData(): Promise<void> {
  await cleanupPrisma.$transaction(async (tx) => {
    const [internalUsers, supplierUsers, suppliers, projects] =
      await Promise.all([
        tx.internalUser.findMany({
          where: {
            OR: [
              { username: { in: [adminUsername, internalUsername] } },
              { email: { in: [adminEmail, internalEmail] } },
            ],
          },
          select: { id: true },
        }),
        tx.supplierUser.findMany({
          where: {
            OR: [{ username: supplierUsername }, { email: supplierEmail }],
          },
          select: { id: true },
        }),
        tx.supplier.findMany({
          where: { code: supplierCode },
          select: { id: true },
        }),
        tx.project.findMany({
          where: { code: projectCode },
          select: { id: true },
        }),
      ]);

    const internalUserIds = internalUsers.map((row) => row.id);
    const supplierUserIds = supplierUsers.map((row) => row.id);
    const supplierIds = suppliers.map((row) => row.id);
    const projectIds = projects.map((row) => row.id);

    const inquiries = projectIds.length
      ? await tx.inquiry.findMany({
          where: { projectId: { in: projectIds } },
          select: { id: true },
        })
      : [];
    const inquiryIds = inquiries.map((row) => row.id);

    const quoteWhere: Prisma.QuoteWhereInput[] = [
      ...(inquiryIds.length
        ? [{ inquiryId: { in: inquiryIds } } as Prisma.QuoteWhereInput]
        : []),
      ...(supplierIds.length
        ? [{ supplierId: { in: supplierIds } } as Prisma.QuoteWhereInput]
        : []),
    ];
    const quotes = quoteWhere.length
      ? await tx.quote.findMany({
          where: { OR: quoteWhere },
          select: { id: true },
        })
      : [];
    const quoteIds = quotes.map((row) => row.id);

    const invitationWhere: Prisma.InquirySupplierWhereInput[] = [
      ...(inquiryIds.length
        ? [
            {
              inquiryId: { in: inquiryIds },
            } as Prisma.InquirySupplierWhereInput,
          ]
        : []),
      ...(supplierIds.length
        ? [
            {
              supplierId: { in: supplierIds },
            } as Prisma.InquirySupplierWhereInput,
          ]
        : []),
    ];
    const invitations = invitationWhere.length
      ? await tx.inquirySupplier.findMany({
          where: { OR: invitationWhere },
          select: { id: true },
        })
      : [];
    const invitationIds = invitations.map((row) => row.id);

    const orderWhere: Prisma.OrderWhereInput[] = [
      ...(projectIds.length
        ? [{ projectId: { in: projectIds } } as Prisma.OrderWhereInput]
        : []),
      ...(inquiryIds.length
        ? [{ inquiryId: { in: inquiryIds } } as Prisma.OrderWhereInput]
        : []),
      ...(supplierIds.length
        ? [{ supplierId: { in: supplierIds } } as Prisma.OrderWhereInput]
        : []),
      ...(quoteIds.length
        ? [{ quoteId: { in: quoteIds } } as Prisma.OrderWhereInput]
        : []),
    ];
    const orders = orderWhere.length
      ? await tx.order.findMany({
          where: { OR: orderWhere },
          select: { id: true },
        })
      : [];
    const orderIds = orders.map((row) => row.id);
    const contracts = orderIds.length
      ? await tx.contract.findMany({
          where: { orderId: { in: orderIds } },
          select: { id: true },
        })
      : [];
    const contractIds = contracts.map((row) => row.id);

    const internalSessionWhere: Prisma.InternalSessionWhereInput[] = [
      ...(internalUserIds.length
        ? [
            {
              userId: { in: internalUserIds },
            } as Prisma.InternalSessionWhereInput,
          ]
        : []),
      ...(adminSessionToken
        ? [
            {
              token: adminSessionToken,
            } as Prisma.InternalSessionWhereInput,
          ]
        : []),
    ];
    const [internalSessions, supplierSessions] = await Promise.all([
      internalSessionWhere.length
        ? tx.internalSession.findMany({
            where: { OR: internalSessionWhere },
            select: { id: true },
          })
        : Promise.resolve([]),
      supplierUserIds.length
        ? tx.supplierSession.findMany({
            where: { userId: { in: supplierUserIds } },
            select: { id: true },
          })
        : Promise.resolve([]),
    ]);
    const internalSessionIds = internalSessions.map((row) => row.id);
    const supplierSessionIds = supplierSessions.map((row) => row.id);

    const auditWhere: Prisma.AuditLogWhereInput[] = [
      ...(internalUserIds.length || supplierUserIds.length
        ? [{ actorId: { in: [...internalUserIds, ...supplierUserIds] } }]
        : []),
      ...internalUserIds.map((targetId) => ({
        targetType: 'internal_user',
        targetId,
      })),
      ...supplierUserIds.map((targetId) => ({
        targetType: 'supplier_user',
        targetId,
      })),
      ...internalSessionIds.map((targetId) => ({
        targetType: 'internal_session',
        targetId,
      })),
      ...supplierSessionIds.map((targetId) => ({
        targetType: 'supplier_session',
        targetId,
      })),
      ...projectIds.map((targetId) => ({ targetType: 'project', targetId })),
      ...supplierIds.map((targetId) => ({ targetType: 'supplier', targetId })),
      ...inquiryIds.map((targetId) => ({ targetType: 'inquiry', targetId })),
      ...invitationIds.map((targetId) => ({
        targetType: 'inquiry_supplier',
        targetId,
      })),
      ...quoteIds.map((targetId) => ({ targetType: 'quote', targetId })),
      ...orderIds.map((targetId) => ({ targetType: 'order', targetId })),
      ...contractIds.map((targetId) => ({ targetType: 'contract', targetId })),
    ];
    if (auditWhere.length) {
      await tx.auditLog.deleteMany({ where: { OR: auditWhere } });
    }

    const mailWhere: Prisma.MailLogWhereInput[] = [
      { toEmails: { contains: internalEmail, mode: 'insensitive' } },
      { toEmails: { contains: supplierEmail, mode: 'insensitive' } },
      ...internalUserIds.map((relatedId) => ({
        relatedType: 'internal_user',
        relatedId,
      })),
      ...supplierUserIds.map((relatedId) => ({
        relatedType: 'supplier_user',
        relatedId,
      })),
      ...invitationIds.map((relatedId) => ({
        relatedType: 'inquiry_supplier',
        relatedId,
      })),
      ...quoteIds.map((relatedId) => ({
        relatedType: 'quote',
        relatedId,
      })),
      ...orderIds.map((relatedId) => ({
        relatedType: 'order',
        relatedId,
      })),
    ];
    await tx.mailLog.deleteMany({ where: { OR: mailWhere } });

    if (contractIds.length) {
      await tx.contractFile.deleteMany({
        where: { contractId: { in: contractIds } },
      });
      await tx.contract.deleteMany({ where: { id: { in: contractIds } } });
    }
    if (orderIds.length) {
      await tx.acceptanceCertificate.deleteMany({
        where: { orderId: { in: orderIds } },
      });
      await tx.invoice.deleteMany({ where: { orderId: { in: orderIds } } });
      await tx.order.deleteMany({ where: { id: { in: orderIds } } });
    }
    if (quoteIds.length) {
      await tx.quote.deleteMany({ where: { id: { in: quoteIds } } });
    }
    if (invitationIds.length) {
      await tx.inquirySupplier.deleteMany({
        where: { id: { in: invitationIds } },
      });
    }
    if (inquiryIds.length) {
      await tx.inquiry.deleteMany({ where: { id: { in: inquiryIds } } });
    }
    if (projectIds.length) {
      await tx.project.deleteMany({ where: { id: { in: projectIds } } });
    }
    if (supplierIds.length) {
      await tx.supplierVisibilityUser.deleteMany({
        where: { supplierId: { in: supplierIds } },
      });
      await tx.supplierRating.deleteMany({
        where: { supplierId: { in: supplierIds } },
      });
    }
    if (supplierUserIds.length) {
      await tx.supplierSession.deleteMany({
        where: { userId: { in: supplierUserIds } },
      });
      await tx.supplierAccount.deleteMany({
        where: { userId: { in: supplierUserIds } },
      });
      await tx.supplierUser.deleteMany({
        where: { id: { in: supplierUserIds } },
      });
    }
    await tx.supplierVerification.deleteMany({
      where: {
        identifier: { contains: supplierEmail, mode: 'insensitive' },
      },
    });
    if (supplierIds.length) {
      await tx.supplier.deleteMany({ where: { id: { in: supplierIds } } });
    }

    if (internalSessionWhere.length) {
      await tx.internalSession.deleteMany({
        where: { OR: internalSessionWhere },
      });
    }
    if (internalUserIds.length) {
      await tx.internalAccount.deleteMany({
        where: { userId: { in: internalUserIds } },
      });
      await tx.internalUser.deleteMany({
        where: { id: { in: internalUserIds } },
      });
    }
    await tx.internalVerification.deleteMany({
      where: {
        identifier: {
          in: [adminEmail.toLowerCase(), internalEmail.toLowerCase()],
          mode: 'insensitive',
        },
      },
    });
  });
}

describe('采购主流程真实 API E2E', () => {
  let app: INestApplication | undefined;
  let internalAgent: ReturnType<typeof request.agent>;
  let supplierAgent: ReturnType<typeof request.agent>;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication({ bodyParser: false });
    app.setGlobalPrefix('api');
    app.useGlobalFilters(new AllExceptionsFilter());
    app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
    app.useGlobalPipes(new StandardSchemaValidationPipe());

    const expressApp = app
      .getHttpAdapter()
      .getInstance() as express.Application;
    expressApp.disable('x-powered-by');
    expressApp.use(
      ['/api/auth/internal', '/api/auth/supplier'],
      (
        req: express.Request,
        res: express.Response,
        next: express.NextFunction,
      ) => {
        if (req.originalUrl.includes('/sign-up')) {
          res.status(404).json({ code: 'NOT_FOUND', message: 'Not Found' });
          return;
        }
        next();
      },
    );

    const internalAuth = app.get<InternalAuth>(INTERNAL_AUTH);
    const supplierAuth = app.get<SupplierAuth>(SUPPLIER_AUTH);
    const admin = await internalAuth.api.signUpEmail({
      body: {
        email: adminEmail,
        password: adminPassword,
        name: 'E2E 引导管理员',
        username: adminUsername,
        displayUsername: adminUsername,
      } as never,
    });
    await cleanupPrisma.internalUser.update({
      where: { id: admin.user.id },
      data: { role: 'ADMIN', emailVerified: true, mustChangePassword: false },
    });
    expressApp.all(
      '/api/auth/internal/{*splat}',
      toNodeHandler(internalAuth as never),
    );
    expressApp.all(
      '/api/auth/supplier/{*splat}',
      toNodeHandler(supplierAuth as never),
    );
    expressApp.use(express.json({ limit: '2mb' }));
    expressApp.use(express.urlencoded({ extended: true, limit: '2mb' }));

    await app.init();
    internalAgent = request.agent(app.getHttpServer());
    supplierAgent = request.agent(app.getHttpServer());
  }, 60_000);

  afterAll(async () => {
    try {
      await app?.close();
    } finally {
      try {
        await cleanupTestData();
      } finally {
        await cleanupPrisma.$disconnect();
      }
    }
  }, 120_000);

  it('双端改密后完成询价、报价、选标并生成金额正确的订单与合同', async () => {
    const adminLogin = await internalAgent
      .post('/api/auth/internal/sign-in/username')
      .send({
        username: adminUsername,
        password: adminPassword,
      });
    adminSessionToken =
      typeof adminLogin.body?.token === 'string' ? adminLogin.body.token : null;
    expect(adminLogin.status).toBe(200);
    expect(adminSessionToken).toEqual(expect.any(String));

    const internalAccount = unwrap<{
      id: string;
      initialPassword: string;
      mailStatus: string;
    }>(
      await internalAgent.post('/api/admin/users').send({
        name: `E2E 内部用户 ${suffix}`,
        username: internalUsername,
        email: internalEmail,
        role: 'MEMBER',
      }),
      201,
    );
    expect(internalAccount.initialPassword).toEqual(expect.any(String));
    expect(internalAccount.mailStatus).toBe('PENDING');

    const internalLogin = await internalAgent
      .post('/api/auth/internal/sign-in/username')
      .send({
        username: internalUsername,
        password: internalAccount.initialPassword,
      });
    expect(internalLogin.status).toBe(200);

    expectBusinessError(
      await internalAgent.get('/api/projects'),
      403,
      'PASSWORD_CHANGE_REQUIRED',
    );

    const internalPasswordChange = await internalAgent
      .post('/api/auth/internal/change-password')
      .send({
        currentPassword: internalAccount.initialPassword,
        newPassword: internalNewPassword,
        revokeOtherSessions: true,
      });
    expect(internalPasswordChange.status).toBe(200);
    expect(internalPasswordChange.body.token).toEqual(expect.any(String));
    const internalMe = unwrap<{ id: string; mustChangePassword: boolean }>(
      await internalAgent.get('/api/me'),
    );
    expect(internalMe).toMatchObject({
      id: internalAccount.id,
      mustChangePassword: false,
    });

    const project = unwrap<{ id: string; code: string }>(
      await internalAgent.post('/api/projects').send({
        code: projectCode,
        name: `E2E 采购项目 ${suffix}`,
        contactName: 'E2E 采购联系人',
        contactEmail: internalEmail,
      }),
      201,
    );
    expect(project.code).toBe(projectCode);

    const supplier = unwrap<{ id: string; code: string }>(
      await internalAgent.post('/api/suppliers').send({
        code: supplierCode,
        name: `E2E 供应商 ${suffix}`,
        visibilityScope: 'ALL',
      }),
      201,
    );
    expect(supplier.code).toBe(supplierCode);

    const supplierAccount = unwrap<{
      id: string;
      supplierId: string;
      initialPassword: string;
      mailStatus: string;
    }>(
      await internalAgent.post(`/api/suppliers/${supplier.id}/accounts`).send({
        name: `E2E 供应商用户 ${suffix}`,
        username: supplierUsername,
        email: supplierEmail,
        isPrimary: true,
      }),
      201,
    );
    expect(supplierAccount).toMatchObject({
      supplierId: supplier.id,
      mailStatus: 'PENDING',
    });
    expect(supplierAccount.initialPassword).toEqual(expect.any(String));

    const supplierLogin = await supplierAgent
      .post('/api/auth/supplier/sign-in/username')
      .send({
        username: supplierUsername,
        password: supplierAccount.initialPassword,
      });
    expect(supplierLogin.status).toBe(200);

    expectBusinessError(
      await supplierAgent.get('/api/supplier/inquiries'),
      403,
      'PASSWORD_CHANGE_REQUIRED',
    );

    const supplierPasswordChange = await supplierAgent
      .post('/api/auth/supplier/change-password')
      .send({
        currentPassword: supplierAccount.initialPassword,
        newPassword: supplierNewPassword,
        revokeOtherSessions: true,
      });
    expect(supplierPasswordChange.status).toBe(200);
    expect(supplierPasswordChange.body.token).toEqual(expect.any(String));
    const supplierMe = unwrap<{
      user: { id: string; supplierId: string; mustChangePassword: boolean };
    }>(await supplierAgent.get('/api/supplier/me'));
    expect(supplierMe.user).toMatchObject({
      id: supplierAccount.id,
      supplierId: supplier.id,
      mustChangePassword: false,
    });

    const inquiry = unwrap<{
      id: string;
      projectId: string;
      status: string;
      quantity: string;
    }>(
      await internalAgent.post(`/api/projects/${project.id}/inquiries`).send({
        title: `E2E 询价 ${suffix}`,
        description: '真实 API 主流程验证',
        quantity,
        unit: '件',
        deadline: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
        invitedSupplierIds: [supplier.id],
      }),
      201,
    );
    expect(inquiry).toMatchObject({ projectId: project.id, status: 'DRAFT' });
    expect(new Prisma.Decimal(inquiry.quantity).eq(quantity)).toBe(true);

    const sendResult = unwrap<{ sent: number; failed: number }>(
      await internalAgent.post(`/api/inquiries/${inquiry.id}/send`).send({}),
      201,
    );
    expect(sendResult).toEqual({ sent: 1, failed: 0 });

    const quote = unwrap<{
      id: string;
      inquiryId: string;
      supplierId: string;
      unitPrice: string;
      totalPrice: string;
      quantitySnapshot: string;
      version: number;
    }>(
      await supplierAgent
        .put(`/api/supplier/inquiries/${inquiry.id}/quote`)
        .send({
          unitPrice,
          currency: 'CNY',
          deliveryDays: 7,
          validUntil: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
          note: `E2E 报价 ${suffix}`,
        }),
    );
    expect(quote).toMatchObject({
      inquiryId: inquiry.id,
      supplierId: supplier.id,
      version: 1,
    });
    const expectedAmount = new Prisma.Decimal(quantity)
      .mul(unitPrice)
      .toDecimalPlaces(2);
    expect(new Prisma.Decimal(quote.unitPrice).eq(unitPrice)).toBe(true);
    expect(new Prisma.Decimal(quote.quantitySnapshot).eq(quantity)).toBe(true);
    expect(new Prisma.Decimal(quote.totalPrice).eq(expectedAmount)).toBe(true);

    const closedInquiry = unwrap<{ id: string; status: string }>(
      await internalAgent.post(`/api/inquiries/${inquiry.id}/close`),
      201,
    );
    expect(closedInquiry).toMatchObject({ id: inquiry.id, status: 'CLOSED' });

    const awardedOrder = unwrap<{
      id: string;
      inquiryId: string;
      supplierId: string;
      quoteId: string;
      amount: string;
      status: string;
      contract: { id: string; orderId: string; status: string } | null;
    }>(
      await internalAgent
        .post(`/api/inquiries/${inquiry.id}/award`)
        .send({ supplierId: supplier.id }),
      201,
    );
    expect(awardedOrder).toMatchObject({
      inquiryId: inquiry.id,
      supplierId: supplier.id,
      quoteId: quote.id,
      status: 'PENDING_CONTRACT',
      contract: {
        orderId: awardedOrder.id,
        status: 'PENDING_SUBMISSION',
      },
    });
    expect(new Prisma.Decimal(awardedOrder.amount).eq(expectedAmount)).toBe(
      true,
    );

    const [persistedOrder, persistedInquiry] = await Promise.all([
      internalAgent.get(`/api/orders/${awardedOrder.id}`),
      internalAgent.get(`/api/inquiries/${inquiry.id}`),
    ]);
    const orderDetail = unwrap<{
      id: string;
      inquiryId: string;
      quoteId: string;
      amount: string;
      status: string;
      contract: { id: string; orderId: string; status: string } | null;
    }>(persistedOrder);
    expect(orderDetail).toMatchObject({
      id: awardedOrder.id,
      inquiryId: inquiry.id,
      quoteId: quote.id,
      status: 'PENDING_CONTRACT',
      contract: {
        id: awardedOrder.contract?.id,
        orderId: awardedOrder.id,
        status: 'PENDING_SUBMISSION',
      },
    });
    expect(new Prisma.Decimal(orderDetail.amount).eq(expectedAmount)).toBe(
      true,
    );
    expect(
      unwrap<{ id: string; status: string }>(persistedInquiry),
    ).toMatchObject({
      id: inquiry.id,
      status: 'AWARDED',
    });
  }, 120_000);
});
