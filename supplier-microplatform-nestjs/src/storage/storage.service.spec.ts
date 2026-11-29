import { describe, expect, it, vi } from 'vitest';
import { readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertFileMagic, StorageService } from './storage.service.js';
import { AppException } from '../common/errors/app.exception.js';
import { ErrorCode } from '../common/errors/error-codes.js';
import type { Env } from '../config/env.js';
import type { PrismaService } from '../prisma/prisma.service.js';

const env = {
  STORAGE_DIR: '/tmp/supplier-microplatform-test',
  FILE_SIGNING_SECRET: 's'.repeat(32),
  INTERNAL_AUTH_SECRET: 'i'.repeat(32),
} as unknown as Env;

function service({
  attachment,
  uploaderSupplierId = 'sup1',
  contractSupplierId = 'sup1',
  orderSupplierId = 'sup1',
  invoiceSupplierId = 'sup1',
  invited = true,
}: {
  attachment: Record<string, unknown> | null;
  uploaderSupplierId?: string | null;
  contractSupplierId?: string | null;
  orderSupplierId?: string | null;
  invoiceSupplierId?: string | null;
  invited?: boolean;
}): StorageService {
  const prisma = {
    attachment: { findUnique: vi.fn(async () => attachment) },
    supplierUser: {
      findUnique: vi.fn(async () =>
        uploaderSupplierId === null ? null : { supplierId: uploaderSupplierId },
      ),
    },
    inquirySupplier: {
      findUnique: vi.fn(async () => (invited ? { id: 'invitation1' } : null)),
    },
    contract: {
      findUnique: vi.fn(async () =>
        contractSupplierId === null
          ? null
          : { order: { supplierId: contractSupplierId } },
      ),
    },
    order: {
      findUnique: vi.fn(async () =>
        orderSupplierId === null ? null : { supplierId: orderSupplierId },
      ),
    },
    invoice: {
      findUnique: vi.fn(async () =>
        invoiceSupplierId === null
          ? null
          : { order: { supplierId: invoiceSupplierId } },
      ),
    },
  };
  return new StorageService(env, prisma as unknown as PrismaService);
}

const supplierContract = {
  id: 'att1',
  scope: 'CONTRACT',
  scopeId: 'contract1',
  uploadedByType: 'SUPPLIER',
  uploadedById: 's1',
};

const supplierTemp = {
  id: 'att2',
  scope: 'TEMP',
  scopeId: null,
  uploadedByType: 'SUPPLIER',
  uploadedById: 's1',
};

const orderAttachmentCases = [
  {
    label: '合同回传件',
    scope: 'CONTRACT',
    scopeId: 'contract1',
    crossOptions: { contractSupplierId: 'sup2' },
  },
  {
    label: '签署版验收单',
    scope: 'ORDER',
    scopeId: 'order1',
    crossOptions: { orderSupplierId: 'sup2' },
  },
  {
    label: '发票附件',
    scope: 'INVOICE',
    scopeId: 'invoice1',
    crossOptions: { invoiceSupplierId: 'sup2' },
  },
] as const;

function orderAttachment(
  testCase: (typeof orderAttachmentCases)[number],
  uploadedByType: 'INTERNAL' | 'SUPPLIER',
) {
  return {
    id: 'att-business',
    scope: testCase.scope,
    scopeId: testCase.scopeId,
    uploadedByType,
    uploadedById: uploadedByType === 'INTERNAL' ? 'u1' : 's2',
  };
}

const currentSupplier = {
  kind: 'SUPPLIER',
  id: 's1',
  supplierId: 'sup1',
} as const;

describe('StorageService.canAccess', () => {
  it('内部用户可访问供应商上传的已绑定附件', async () => {
    const storage = service({ attachment: supplierContract });
    await expect(
      storage.canAccess('att1', { kind: 'INTERNAL', id: 'u1' }),
    ).resolves.toBe(true);
  });

  it('内部用户不能访问他人的临时附件', async () => {
    const storage = service({ attachment: supplierTemp });
    await expect(
      storage.canAccess('att2', { kind: 'INTERNAL', id: 'u1' }),
    ).resolves.toBe(false);
  });

  it('供应商可访问同企业附件，不能访问其他企业附件', async () => {
    const quoteAttachment = { ...supplierContract, scope: 'QUOTE', scopeId: 'q1' };
    const same = service({ attachment: quoteAttachment });
    const other = service({
      attachment: { ...quoteAttachment, uploadedById: 's2' },
      uploaderSupplierId: 'sup2',
    });

    await expect(same.canAccess('att1', currentSupplier)).resolves.toBe(true);
    await expect(other.canAccess('att1', currentSupplier)).resolves.toBe(false);
  });

  it('受邀供应商可读取内部上传的询价附件，未受邀企业不可读取', async () => {
    const inquiryAttachment = {
      id: 'att-inquiry',
      scope: 'INQUIRY',
      scopeId: 'inquiry1',
      uploadedByType: 'INTERNAL',
      uploadedById: 'u1',
    };
    const invitedStorage = service({ attachment: inquiryAttachment });
    const otherStorage = service({ attachment: inquiryAttachment, invited: false });

    await expect(
      invitedStorage.canAccess('att-inquiry', currentSupplier),
    ).resolves.toBe(true);
    await expect(
      otherStorage.canAccess('att-inquiry', currentSupplier),
    ).resolves.toBe(false);
  });

  it.each(orderAttachmentCases)(
    '本企业供应商可读取内部上传的$label',
    async (testCase) => {
      const storage = service({
        attachment: orderAttachment(testCase, 'INTERNAL'),
      });
      await expect(
        storage.canAccess('att-business', currentSupplier),
      ).resolves.toBe(true);
    },
  );

  it.each(orderAttachmentCases)(
    '本企业供应商可读取供应商上传的$label',
    async (testCase) => {
      const storage = service({
        attachment: orderAttachment(testCase, 'SUPPLIER'),
      });
      await expect(
        storage.canAccess('att-business', currentSupplier),
      ).resolves.toBe(true);
    },
  );

  it.each(orderAttachmentCases)(
    '跨企业供应商不能读取$label',
    async (testCase) => {
      const storage = service({
        attachment: orderAttachment(testCase, 'INTERNAL'),
        ...testCase.crossOptions,
      });
      await expect(
        storage.canAccess('att-business', currentSupplier),
      ).resolves.toBe(false);
    },
  );

  it('同企业其他账号不能读取临时附件', async () => {
    const storage = service({ attachment: supplierTemp });
    await expect(
      storage.canAccess('att2', {
        kind: 'SUPPLIER',
        id: 's2',
        supplierId: 'sup1',
      }),
    ).resolves.toBe(false);
  });
});

describe('StorageService 签名', () => {
  it('生成的签名可通过校验', () => {
    const storage = service({ attachment: supplierContract });
    const { url } = storage.createSignedUrl('att1', 300);
    const query = new URLSearchParams(url.split('?')[1]);
    const expires = Number(query.get('expires'));
    const signature = query.get('signature') ?? '';

    expect(storage.verifySignature('att1', expires, signature)).toBe(true);
  });

  it('篡改签名返回 INVALID_FILE_SIGNATURE', () => {
    const storage = service({ attachment: supplierContract });
    const { expiresAt } = storage.createSignedUrl('att1', 300);

    expect(() =>
      storage.assertSignature('att1', expiresAt, 'tampered'),
    ).toThrowError(AppException);
    try {
      storage.assertSignature('att1', expiresAt, 'tampered');
    } catch (error) {
      const appError = error as AppException;
      expect(appError.code).toBe(ErrorCode.INVALID_FILE_SIGNATURE);
      expect(appError.getStatus()).toBe(403);
    }
  });

  it('过期链接校验失败', () => {
    const storage = service({ attachment: supplierContract });
    const past = Math.floor(Date.now() / 1000) - 10;
    const signature = (storage as unknown as {
      sign: (id: string, expires: number) => string;
    }).sign('att1', past);

    expect(storage.verifySignature('att1', past, signature)).toBe(false);
  });

  it('签名绑定用户与用途，跨用户或跨用途不可复用', () => {
    const storage = service({ attachment: supplierContract });
    const context = { userId: 'u1', purpose: 'quote:q1' };
    const { expiresAt, url } = storage.createSignedUrl('att1', 300, context);
    const signature = new URLSearchParams(url.split('?')[1]).get('signature') ?? '';

    expect(storage.verifySignature('att1', expiresAt, signature, context)).toBe(true);
    expect(
      storage.verifySignature('att1', expiresAt, signature, {
        userId: 'u2',
        purpose: 'quote:q1',
      }),
    ).toBe(false);
    expect(
      storage.verifySignature('att1', expiresAt, signature, {
        userId: 'u1',
        purpose: 'quote:q2',
      }),
    ).toBe(false);
    expect(storage.verifySignature('att1', expiresAt, signature)).toBe(false);
  });
});

function uploadService(attachment: Record<string, unknown> | null = null) {
  const storageDir = join(tmpdir(), `supplier-microplatform-upload-${Date.now()}`);
  const create = vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
    id: 'att-new',
    createdAt: new Date(),
    ...data,
  }));
  const deleteMock = vi.fn(async () => ({ id: 'att1' }));
  const prisma = {
    attachment: {
      findUnique: vi.fn(async () => attachment),
      create,
      delete: deleteMock,
    },
  };
  const uploadEnv = {
    ...env,
    STORAGE_DIR: storageDir,
  } as unknown as Env;
  return {
    storage: new StorageService(uploadEnv, prisma as unknown as PrismaService),
    create,
    deleteMock,
    storageDir,
  };
}

function uploadFile(
  originalname: string,
  mimetype: string,
  buffer = Buffer.from('%PDF-1.7\n'),
): Express.Multer.File {
  return {
    fieldname: 'file',
    originalname,
    mimetype,
    size: buffer.length,
    buffer,
  } as Express.Multer.File;
}

describe('assertFileMagic', () => {
  it.each([
    { fileName: 'a.pdf', buffer: Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d]) },
    { fileName: 'a.docx', buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04]) },
    { fileName: 'a.xlsx', buffer: Buffer.from([0x50, 0x4b, 0x05, 0x06]) },
    {
      fileName: 'a.doc',
      buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
    },
    {
      fileName: 'a.xls',
      buffer: Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]),
    },
    { fileName: 'a.jpg', buffer: Buffer.from([0xff, 0xd8, 0xff]) },
    {
      fileName: 'a.png',
      buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    },
  ])('接受 $fileName 的真实文件魔数', ({ fileName, buffer }) => {
    expect(() => assertFileMagic(fileName, buffer)).not.toThrow();
  });

  it('拒绝仅修改扩展名的伪文件', () => {
    expect(() => assertFileMagic('fake.pdf', Buffer.from('plain text'))).toThrowError(
      '文件内容与扩展名不匹配',
    );
  });
});

describe('StorageService 上传白名单', () => {
  it('拒绝不在白名单内的扩展名', async () => {
    const { storage } = uploadService();
    await expect(
      storage.save(uploadFile('payload.exe', 'application/octet-stream'), {
        type: 'INTERNAL',
        id: 'u1',
      }),
    ).rejects.toMatchObject({
      code: ErrorCode.FILE_TYPE_NOT_ALLOWED,
    });
  });

  it('拒绝扩展名与 MIME 不匹配的文件', async () => {
    const { storage } = uploadService();
    await expect(
      storage.save(uploadFile('contract.pdf', 'image/png'), {
        type: 'INTERNAL',
        id: 'u1',
      }),
    ).rejects.toMatchObject({ code: ErrorCode.FILE_TYPE_NOT_ALLOWED });
  });

  it('接受白名单文件并清洗文件名', async () => {
    const { storage, create, storageDir } = uploadService();
    try {
      const saved = await storage.save(
        uploadFile('../../etc/passwd.pdf', 'application/pdf'),
        { type: 'INTERNAL', id: 'u1' },
      );
      expect(saved.fileName).not.toContain('/');
      expect(saved.fileName.endsWith('.pdf')).toBe(true);
      expect(create).toHaveBeenCalledTimes(1);
      const data = create.mock.calls[0]?.[0]?.data as {
        storageKey: string;
      };
      await rm(join(storageDir, data.storageKey));
    } finally {
      await rm(storageDir, { recursive: true, force: true });
    }
  });

  it('数据库记录创建失败时补偿删除已落盘文件', async () => {
    const { storage, create, storageDir } = uploadService();
    create.mockRejectedValueOnce(new Error('db down'));
    try {
      await expect(
        storage.save(uploadFile('contract.pdf', 'application/pdf'), {
          type: 'INTERNAL',
          id: 'u1',
        }),
      ).rejects.toThrow('db down');
      const data = create.mock.calls[0]?.[0]?.data as { storageKey: string };
      await expect(readFile(join(storageDir, data.storageKey))).rejects.toThrow();
    } finally {
      await rm(storageDir, { recursive: true, force: true });
    }
  });

  it('空文件名回退为 file', async () => {
    const { storage, create } = uploadService();
    await expect(
      storage.save(uploadFile('   ', 'application/pdf'), {
        type: 'INTERNAL',
        id: 'u1',
      }),
    ).rejects.toMatchObject({ code: ErrorCode.FILE_TYPE_NOT_ALLOWED });
    expect(create).not.toHaveBeenCalled();
  });
});

describe('StorageService.bind', () => {
  it('使用调用方事务客户端校验并绑定临时附件', async () => {
    const rootAttachment = { findMany: vi.fn(), updateMany: vi.fn() };
    const storage = new StorageService(env, {
      attachment: rootAttachment,
    } as unknown as PrismaService);
    const tx = {
      attachment: {
        findMany: vi.fn(async () => [
          {
            id: 'att1',
            scope: 'TEMP',
            uploadedByType: 'INTERNAL',
            uploadedById: 'u1',
          },
        ]),
        updateMany: vi.fn(async () => ({ count: 1 })),
      },
    };

    await storage.bind(
      ['att1'],
      'INQUIRY',
      'i1',
      'GENERAL',
      { type: 'INTERNAL', id: 'u1' },
      tx as never,
    );

    expect(tx.attachment.updateMany).toHaveBeenCalledWith({
      where: {
        id: { in: ['att1'] },
        scope: 'TEMP',
        uploadedByType: 'INTERNAL',
        uploadedById: 'u1',
      },
      data: {
        scope: 'INQUIRY',
        scopeId: 'i1',
        kind: 'GENERAL',
        expiresAt: null,
      },
    });
    expect(rootAttachment.findMany).not.toHaveBeenCalled();
    expect(rootAttachment.updateMany).not.toHaveBeenCalled();
  });
});

describe('StorageService.deleteTemp', () => {
  const tempAttachment = {
    id: 'att2',
    scope: 'TEMP',
    storageKey: '2026/01/att2.pdf',
    uploadedByType: 'INTERNAL',
    uploadedById: 'u1',
  };

  it('上传者可删除自己的临时附件', async () => {
    const { storage, deleteMock } = uploadService(tempAttachment);
    await expect(
      storage.deleteTemp('att2', { type: 'INTERNAL', id: 'u1' }),
    ).resolves.toBeUndefined();
    expect(deleteMock).toHaveBeenCalledWith({ where: { id: 'att2' } });
  });

  it('非上传者不能删除', async () => {
    const { storage, deleteMock } = uploadService(tempAttachment);
    await expect(
      storage.deleteTemp('att2', { type: 'INTERNAL', id: 'u2' }),
    ).rejects.toMatchObject({ code: ErrorCode.FORBIDDEN });
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it('已绑定业务的附件不能删除', async () => {
    const { storage, deleteMock } = uploadService({
      ...tempAttachment,
      scope: 'PROJECT',
    });
    await expect(
      storage.deleteTemp('att2', { type: 'INTERNAL', id: 'u1' }),
    ).rejects.toMatchObject({ code: ErrorCode.INVALID_STATE });
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it('附件不存在返回 NOT_FOUND', async () => {
    const { storage } = uploadService(null);
    await expect(
      storage.deleteTemp('missing', { type: 'INTERNAL', id: 'u1' }),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
  });
});
