import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from '../generated/prisma/client.js';
import { env } from '../config/env.js';

type PrismaServiceOptions = Prisma.PrismaClientOptions & {
  log: Array<{
    level: 'query' | 'warn' | 'error';
    emit: 'event';
  }>;
};

@Injectable()
export class PrismaService
  extends PrismaClient<PrismaServiceOptions>
  implements OnModuleInit, OnModuleDestroy
{
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super({
      adapter: new PrismaPg({ connectionString: env.DATABASE_URL }),
      log: [
        { emit: 'event', level: 'query' },
        { emit: 'event', level: 'warn' },
        { emit: 'event', level: 'error' },
      ],
    });
    this.$on('query', (event) => {
      const entry = JSON.stringify({
        event: 'prisma.query',
        durationMs: event.duration,
        query: event.query.slice(0, 1000),
      });
      if (event.duration >= 500) {
        this.logger.warn(entry);
      } else if (env.NODE_ENV === 'development') {
        this.logger.debug(entry);
      }
    });
    this.$on('warn', (event) => {
      this.logger.warn(JSON.stringify({ event: 'prisma.warning', ...event }));
    });
    this.$on('error', (event) => {
      this.logger.error(JSON.stringify({ event: 'prisma.error', ...event }));
    });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
