import { describe, expect, it, vi } from 'vitest';
import { QuotesService } from './quotes.service.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import type { SupplierAuthUser } from '../../common/types/auth-user.js';
import { ErrorCode } from '../../common/errors/error-codes.js';
import { Prisma } from '../../generated/prisma/client.js';

const supplierUser: SupplierAuthUser = {
  id: 's1',
  supplierId: 'sup1',
  name: '供应商',
  email: 's@local.test',
};

const inquiry = {
  id: 'i1',
  projectId: 'p1',
  title: '询价一',
  status: 'OPEN',
  deadline: new Date(Date.now() + 60 * 60 * 1000),
  quantity: 10,
  unit: '件',
  code: 'INQ-1',
  project: {
    id: 'p1',
    name: '项目',
    code: 'PRJ-1',
    contactName: '联系人',
    contactEmail: 'contact@local.test',
    contactPhone: null,
    createdByUserId: 'u1',
  },
};

const detailQuote = {
  id: 'q1',
  inquiryId: 'i1',
  supplierId: 'sup1',
  unitPrice: 10,
  totalPrice: 100,
  currency: 'CNY',
  deliveryDays: 5,
  validUntil: null,
  note: null,
  version: 1,
  submittedAt: new Date(),
  supplier: { id: 'sup1', name: '供应商A', code: 'SUP-1', ratingAvg: 5 },
  inquiry,
};

function service(options: {
  inquiry?: Record<string, unknown> | null;
  invite?: Record<string, unknown> | null;
  existing?: Record<string, unknown> | null;
  quotes?: Array<Record<string, unknown>>;
  updateCount?: number;
} = {}) {
  const create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
    ...detailQuote,
    ...data,
    unitPrice: data.unitPrice,
  }));
  const updateMany = vi.fn(async () => ({ count: options.updateCount ?? 1 }));
  const quoteFindUnique = vi.fn(
    async (args: { where: Record<string, unknown> }) => {
      if ('inquiryId_supplierId' in args.where) {
        return options.existing ?? null;
      }
      return detailQuote;
    },
  );
  const tx = {
    quote: {
      findUnique: quoteFindUnique,
      findUniqueOrThrow: vi.fn(async () => detailQuote),
      create,
      updateMany,
    },
  };
  const prisma = {
    inquiry: {
      findUnique: vi.fn(async () =>
        'inquiry' in options ? options.inquiry : inquiry,
      ),
    },
    inquirySupplier: {
      findUnique: vi.fn(async () =>
        'invite' in options ? options.invite : { id: 'inv1' },
      ),
    },
    quote: {
      findUnique: quoteFindUnique,
      findMany: vi.fn(async () => options.quotes ?? []),
      create,
      updateMany,
    },
    attachment: { findMany: vi.fn(async () => []) },
    internalUser: {
      findUnique: vi.fn(async () => ({ email: 'creator@local.test' })),
    },
    $transaction: vi.fn(async (callback: (client: typeof tx) => unknown) =>
      callback(tx),
    ),
  };
  const audit = { record: vi.fn(async () => undefined) };
  const mail = { send: vi.fn(async () => undefined) };
  const settings = {
    getPlatformInfo: vi.fn(async () => ({
      name: '供应商微平台',
      url: 'http://localhost:3000',
    })),
  };
  const storage = {
    bind: vi.fn(async () => undefined),
    absolutePath: vi.fn(() => '/tmp/file'),
  };
  const quotes = new QuotesService(
    prisma as unknown as PrismaService,
    audit as never,
    mail as never,
    settings as never,
    storage as never,
  );
  return {
    quotes,
    prisma,
    create,
    update: updateMany,
    updateMany,
    audit,
    mail,
    storage,
    tx,
  };
}

describe('QuotesService.submitQuote 校验', () => {
  it('询价不存在返回 NOT_FOUND', async () => {
    const { quotes } = service({ inquiry: null });
    await expect(
      quotes.submitQuote('missing', supplierUser, { unitPrice: 1 }),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
  });

  it('询价已关闭返回 INVALID_STATE', async () => {
    const { quotes } = service({ inquiry: { ...inquiry, status: 'CLOSED' } });
    await expect(
      quotes.submitQuote('i1', supplierUser, { unitPrice: 1 }),
    ).rejects.toMatchObject({ code: ErrorCode.INVALID_STATE });
  });

  it('超过截止时间返回 INVALID_STATE', async () => {
    const { quotes } = service({
      inquiry: { ...inquiry, deadline: new Date(Date.now() - 1000) },
    });
    await expect(
      quotes.submitQuote('i1', supplierUser, { unitPrice: 1 }),
    ).rejects.toMatchObject({ code: ErrorCode.INVALID_STATE });
  });

  it('未被邀请返回 FORBIDDEN', async () => {
    const { quotes } = service({ invite: null });
    await expect(
      quotes.submitQuote('i1', supplierUser, { unitPrice: 1 }),
    ).rejects.toMatchObject({ code: ErrorCode.FORBIDDEN });
  });
});

describe('QuotesService.submitQuote 写入', () => {
  it('首次报价创建版本 1、按数量计算总价并保存快照', async () => {
    const { quotes, create, audit } = service();
    await quotes.submitQuote('i1', supplierUser, { unitPrice: 12.5 });
    const data = create.mock.calls[0]![0].data;
    expect(data).toEqual(
      expect.objectContaining({
        inquiryId: 'i1',
        supplierId: 'sup1',
        version: 1,
        currency: 'CNY',
        unitSnapshot: '件',
        calculationRuleVersion: 1,
      }),
    );
    expect(data.unitPrice).toBeInstanceOf(Prisma.Decimal);
    expect((data.unitPrice as Prisma.Decimal).toString()).toBe('12.5');
    expect((data.totalPrice as Prisma.Decimal).toFixed(2)).toBe('125.00');
    expect((data.quantitySnapshot as Prisma.Decimal).toString()).toBe('10');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'quote.submitted',
        targetType: 'quote',
      }),
    );
  });

  it('再次报价按预期版本原子递增、刷新快照并在事务内绑定附件', async () => {
    const { quotes, updateMany, storage, tx } = service({
      existing: { ...detailQuote, id: 'q1', version: 2 },
    });
    await quotes.submitQuote('i1', supplierUser, {
      unitPrice: 20,
      expectedVersion: 2,
      attachmentIds: ['att1'],
    });
    expect(updateMany).toHaveBeenCalledWith({
      where: { id: 'q1', version: 2 },
      data: expect.objectContaining({
        version: { increment: 1 },
        unitSnapshot: '件',
        calculationRuleVersion: 1,
      }),
    });
    const data = updateMany.mock.calls[0]![0].data;
    expect((data.totalPrice as Prisma.Decimal).toFixed(2)).toBe('200.00');
    expect((data.quantitySnapshot as Prisma.Decimal).toString()).toBe('10');
    expect(storage.bind).toHaveBeenCalledWith(
      ['att1'],
      'QUOTE',
      'q1',
      'QUOTE_FILE',
      { type: 'SUPPLIER', id: 's1' },
      tx,
    );
  });

  it('报价版本冲突时返回 INVALID_STATE 且不绑定附件', async () => {
    const { quotes, storage } = service({
      existing: { ...detailQuote, id: 'q1', version: 3 },
      updateCount: 0,
    });
    await expect(
      quotes.submitQuote('i1', supplierUser, {
        unitPrice: 20,
        expectedVersion: 2,
        attachmentIds: ['att1'],
      }),
    ).rejects.toMatchObject({ code: ErrorCode.INVALID_STATE });
    expect(storage.bind).not.toHaveBeenCalled();
  });

  it('拒绝与服务器计算结果不一致的篡改总价', async () => {
    const { quotes, create, update } = service();
    await expect(
      quotes.submitQuote('i1', supplierUser, {
        unitPrice: 12.5,
        totalPrice: 126,
      }),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('计算结果 0.005 按 ROUND_HALF_UP 处理为 0.01 并统一币种大写', async () => {
    const { quotes, create } = service({
      inquiry: { ...inquiry, quantity: 0.005 },
    });
    await quotes.submitQuote('i1', supplierUser, {
      unitPrice: 1,
      totalPrice: 0.01,
      currency: 'usd',
    });
    const data = create.mock.calls[0]![0].data;
    expect((data.totalPrice as Prisma.Decimal).toFixed(2)).toBe('0.01');
    expect(data.currency).toBe('USD');
  });

  it.each([
    { label: '负单价', input: { unitPrice: -0.01 } },
    { label: '负总价', input: { unitPrice: 1, totalPrice: -10 } },
    { label: 'NaN 单价', input: { unitPrice: Number.NaN } },
    { label: '无限单价', input: { unitPrice: Number.POSITIVE_INFINITY } },
    { label: '超出 Decimal(16,2) 的单价', input: { unitPrice: 100_000_000_000_000 } },
    { label: '超出 Decimal(16,2) 的计算总价', input: { unitPrice: 10_000_000_000_000 } },
  ])('$label 返回参数错误', async ({ input }) => {
    const { quotes, create, update } = service();
    await expect(
      quotes.submitQuote('i1', supplierUser, input),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
    expect(create).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it('拒绝白名单之外的币种', async () => {
    const { quotes, create } = service();
    await expect(
      quotes.submitQuote('i1', supplierUser, {
        unitPrice: 1,
        currency: 'XXX',
      }),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_FAILED });
    expect(create).not.toHaveBeenCalled();
  });
});

describe('QuotesService.listForInquiry', () => {
  it('标记最低总价与最短交期', async () => {
    const { quotes } = service({
      quotes: [
        {
          ...detailQuote,
          id: 'q1',
          totalPrice: 100,
          deliveryDays: 8,
          supplier: { id: 'sup1', name: 'A', code: 'S1', ratingAvg: 4 },
        },
        {
          ...detailQuote,
          id: 'q2',
          totalPrice: 80,
          deliveryDays: 3,
          supplier: { id: 'sup2', name: 'B', code: 'S2', ratingAvg: 5 },
        },
      ],
    });
    const result = await quotes.listForInquiry('i1');
    const first = result.items[0]!;
    const second = result.items[1]!;
    expect(first.isLowestTotal).toBe(false);
    expect(second.isLowestTotal).toBe(true);
    expect(second.isFastest).toBe(true);
    expect(first.isFastest).toBe(false);
  });

  it('询价不存在返回 NOT_FOUND', async () => {
    const { quotes } = service({ inquiry: null });
    await expect(quotes.listForInquiry('missing')).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
  });
});

describe('QuotesService.exportInquiryQuotes', () => {
  it('生成 Excel 文件内容', async () => {
    const { quotes } = service({
      quotes: [
        {
          ...detailQuote,
          supplier: { id: 'sup1', name: 'A', code: 'S1', ratingAvg: 4 },
        },
      ],
    });
    const result = await quotes.exportInquiryQuotes('i1');
    expect(result.fileName).toBe('报价对比-INQ-1.xlsx');
    expect(result.buffer.length).toBeGreaterThan(0);
  });
});
