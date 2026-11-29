import type { ArgumentsHost } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { AllExceptionsFilter } from './all-exceptions.filter.js';

function host(requestOverrides: Record<string, unknown> = {}) {
  const request = {
    method: 'DELETE',
    originalUrl: '/api/projects/p1?token=secret',
    requestId: 'req-test-123',
    requestStartedAt: Date.now() - 25,
    ...requestOverrides,
  };
  const response = {
    status: vi.fn(),
    json: vi.fn(),
    setHeader: vi.fn(),
  };
  response.status.mockReturnValue(response);
  const argumentsHost = {
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  } as unknown as ArgumentsHost;
  return { request, response, argumentsHost };
}

describe('AllExceptionsFilter', () => {
  it.each([
    ['P2025', 404, 'NOT_FOUND'],
    ['P2034', 409, 'INVALID_STATE'],
    ['P2003', 409, 'INVALID_STATE'],
  ])('将 %s 映射为 %i', async (prismaCode, status, errorCode) => {
    const { response, argumentsHost } = host();
    new AllExceptionsFilter().catch({ code: prismaCode }, argumentsHost);

    expect(response.status).toHaveBeenCalledWith(status);
    expect(response.json).toHaveBeenCalledWith(
      expect.objectContaining({
        success: false,
        error: expect.objectContaining({ code: errorCode }),
        requestId: 'req-test-123',
      }),
    );
    expect(response.setHeader).toHaveBeenCalledWith(
      'x-request-id',
      'req-test-123',
    );
  });

  it('500 日志包含请求上下文但响应不泄露数据库详情', () => {
    const { response, argumentsHost } = host();
    const filter = new AllExceptionsFilter();
    const error = vi
      .spyOn(
        (filter as unknown as { logger: { error: (...args: unknown[]) => void } })
          .logger,
        'error',
      )
      .mockImplementation(() => undefined);
    filter.catch(new Error('database password=secret'), argumentsHost);

    expect(response.status).toHaveBeenCalledWith(500);
    expect(response.json).toHaveBeenCalledWith({
      success: false,
      error: {
        code: 'INTERNAL_ERROR',
        message: '服务器内部错误',
        details: null,
      },
      requestId: 'req-test-123',
    });
    const context = JSON.parse(error.mock.calls[0][0] as string) as Record<
      string,
      unknown
    >;
    expect(context).toMatchObject({
      requestId: 'req-test-123',
      method: 'DELETE',
      path: '/api/projects/p1',
      status: 500,
    });
    expect(context.durationMs).toEqual(expect.any(Number));
  });
});
