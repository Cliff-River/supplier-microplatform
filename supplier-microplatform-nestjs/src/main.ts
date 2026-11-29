import 'dotenv/config';
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { StandardSchemaValidationPipe } from '@nestjs/common';
import express from 'express';
import { toNodeHandler } from 'better-auth/node';
import { AppModule } from './app.module.js';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { ResponseEnvelopeInterceptor } from './common/interceptors/response-envelope.interceptor.js';
import { INTERNAL_AUTH, SUPPLIER_AUTH } from './auth/auth.tokens.js';
import type { InternalAuth, SupplierAuth } from './auth/auth.tokens.js';
import { env } from './config/env.js';

const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;
const httpLogger = new Logger('HTTP');

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.setGlobalPrefix('api');
  app.useGlobalFilters(new AllExceptionsFilter());
  app.useGlobalInterceptors(new ResponseEnvelopeInterceptor());
  app.useGlobalPipes(new StandardSchemaValidationPipe());
  app.enableShutdownHooks();

  const expressApp = app.getHttpAdapter().getInstance();
  expressApp.disable('x-powered-by');
  expressApp.set('trust proxy', env.TRUST_PROXY === 0 ? false : env.TRUST_PROXY);

  const internalAuth = app.get<InternalAuth>(INTERNAL_AUTH);
  const supplierAuth = app.get<SupplierAuth>(SUPPLIER_AUTH);

  expressApp.use(
    (
      request: express.Request & {
        requestId?: string;
        requestStartedAt?: number;
        authUser?: { id: string };
      },
      response: express.Response,
      next: express.NextFunction,
    ) => {
      const incomingRequestId = request.header('x-request-id');
      const requestId =
        incomingRequestId && REQUEST_ID_PATTERN.test(incomingRequestId)
          ? incomingRequestId
          : randomUUID();
      const startedAt = Date.now();
      const path = request.originalUrl.split('?')[0];
      request.requestId = requestId;
      request.requestStartedAt = startedAt;
      response.setHeader('x-request-id', requestId);
      response.setHeader('X-Content-Type-Options', 'nosniff');
      response.setHeader('X-Frame-Options', 'DENY');
      response.setHeader(
        'Content-Security-Policy',
        "default-src 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'; form-action 'none'",
      );
      response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
      response.setHeader(
        'Permissions-Policy',
        'camera=(), microphone=(), geolocation=(), payment=()',
      );
      if (env.NODE_ENV === 'production' && request.secure) {
        response.setHeader(
          'Strict-Transport-Security',
          'max-age=31536000; includeSubDomains',
        );
      }
      if (path.startsWith('/api/auth/')) {
        response.setHeader('Cache-Control', 'no-store');
      }

      response.on('finish', () => {
        const durationMs = Date.now() - startedAt;
        const entry = JSON.stringify({
          requestId,
          method: request.method,
          path,
          status: response.statusCode,
          durationMs,
          actorId: request.authUser?.id ?? null,
        });
        if (durationMs >= 1000 || response.statusCode >= 500) {
          httpLogger.warn(entry);
        } else {
          httpLogger.log(entry);
        }

      });
      next();
    },
  );

  // Better Auth 需要原始请求体，必须在 express.json 之前挂载。
  // 平台不提供公开注册：两套体系均拦截 sign-up 路由，账号仅由内部管理员创建。
  expressApp.use(
    ['/api/auth/internal', '/api/auth/supplier'],
    (
      request: express.Request,
      response: express.Response,
      next: express.NextFunction,
    ) => {
      if (request.originalUrl.includes('/sign-up')) {
        response.status(404).json({ code: 'NOT_FOUND', message: 'Not Found' });
        return;
      }
      next();
    },
  );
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

  await app.listen(env.PORT);
  console.log(
    `API 已启动: http://localhost:${env.PORT}/api（环境: ${env.NODE_ENV}）`,
  );
}

await bootstrap();
