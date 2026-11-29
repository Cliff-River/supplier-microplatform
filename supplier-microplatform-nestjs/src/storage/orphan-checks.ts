import type { PrismaService } from '../prisma/prisma.service.js';

export interface OrphanRow {
  id: string;
  relation: string;
  targetId: string | null;
}

export interface OrphanReport {
  orders: OrphanRow[];
  attachments: OrphanRow[];
  total: number;
}

/** 只读对账，不修改或删除任何业务数据。 */
export async function findOrphans(prisma: PrismaService): Promise<OrphanReport> {
  const [orders, attachments] = await Promise.all([
    prisma.$queryRaw<OrphanRow[]>`
      SELECT o.id, 'order.inquiry' AS relation, o."inquiryId" AS "targetId"
      FROM "order" o LEFT JOIN "inquiry" i ON i.id = o."inquiryId"
      WHERE i.id IS NULL
      UNION ALL
      SELECT o.id, 'order.quote' AS relation, o."quoteId" AS "targetId"
      FROM "order" o LEFT JOIN "quote" q ON q.id = o."quoteId"
      WHERE q.id IS NULL
      UNION ALL
      SELECT o.id, 'order.supplier' AS relation, o."supplierId" AS "targetId"
      FROM "order" o LEFT JOIN "supplier" s ON s.id = o."supplierId"
      WHERE s.id IS NULL
    `,
    prisma.$queryRaw<OrphanRow[]>`
      SELECT a.id, 'attachment.PROJECT' AS relation, a."scopeId" AS "targetId"
      FROM "attachment" a LEFT JOIN "project" p ON p.id = a."scopeId"
      WHERE a.scope = 'PROJECT' AND p.id IS NULL
      UNION ALL
      SELECT a.id, 'attachment.INQUIRY', a."scopeId"
      FROM "attachment" a LEFT JOIN "inquiry" i ON i.id = a."scopeId"
      WHERE a.scope = 'INQUIRY' AND i.id IS NULL
      UNION ALL
      SELECT a.id, 'attachment.QUOTE', a."scopeId"
      FROM "attachment" a LEFT JOIN "quote" q ON q.id = a."scopeId"
      WHERE a.scope = 'QUOTE' AND q.id IS NULL
      UNION ALL
      SELECT a.id, 'attachment.CONTRACT', a."scopeId"
      FROM "attachment" a LEFT JOIN "contract" c ON c.id = a."scopeId"
      WHERE a.scope = 'CONTRACT' AND c.id IS NULL
      UNION ALL
      SELECT a.id, 'attachment.ORDER', a."scopeId"
      FROM "attachment" a LEFT JOIN "order" o ON o.id = a."scopeId"
      WHERE a.scope = 'ORDER' AND o.id IS NULL
      UNION ALL
      SELECT a.id, 'attachment.INVOICE', a."scopeId"
      FROM "attachment" a LEFT JOIN "invoice" i ON i.id = a."scopeId"
      WHERE a.scope = 'INVOICE' AND i.id IS NULL
      UNION ALL
      SELECT a.id, 'attachment.SUPPLIER', a."scopeId"
      FROM "attachment" a LEFT JOIN "supplier" s ON s.id = a."scopeId"
      WHERE a.scope = 'SUPPLIER' AND s.id IS NULL
    `,
  ]);
  return {
    orders,
    attachments,
    total: orders.length + attachments.length,
  };
}
