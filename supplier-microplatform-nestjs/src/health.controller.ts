import { Controller, Get, Res } from '@nestjs/common';
import { constants } from 'node:fs';
import { access, mkdir } from 'node:fs/promises';
import type { Response } from 'express';
import { PrismaService } from './prisma/prisma.service.js';
import { env } from './config/env.js';

@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  async check(@Res({ passthrough: true }) response: Response) {
    const startedAt = Date.now();
    const [database, storage] = await Promise.allSettled([
      this.prisma.$queryRaw`SELECT 1`,
      (async () => {
        await mkdir(env.STORAGE_DIR, { recursive: true });
        await access(env.STORAGE_DIR, constants.R_OK | constants.W_OK);
      })(),
    ]);
    const healthy =
      database.status === 'fulfilled' && storage.status === 'fulfilled';
    response.status(healthy ? 200 : 503);
    return {
      status: healthy ? 'ok' : 'error',
      database: database.status === 'fulfilled' ? 'up' : 'down',
      storage: storage.status === 'fulfilled' ? 'writable' : 'unavailable',
      smtp:
        env.MAIL_HOST && env.MAIL_PORT && env.MAIL_FROM
          ? 'configured'
          : 'not_configured',
      latencyMs: Date.now() - startedAt,
      timestamp: new Date().toISOString(),
    };
  }
}
