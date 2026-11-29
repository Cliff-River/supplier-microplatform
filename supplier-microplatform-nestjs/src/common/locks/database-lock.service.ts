import { Inject, Injectable } from '@nestjs/common';
import { Client } from 'pg';
import { ENV, type Env } from '../../config/env.js';

export interface DatabaseLockResult<T> {
  acquired: boolean;
  value?: T;
}

@Injectable()
export class DatabaseLockService {
  constructor(@Inject(ENV) private readonly env: Env) {}

  /** 每次任务使用独立连接，未获得 advisory lock 的实例直接跳过。 */
  async runExclusive<T>(
    lockKey: number,
    task: () => Promise<T>,
  ): Promise<DatabaseLockResult<T>> {
    const client = new Client({ connectionString: this.env.DATABASE_URL });
    await client.connect();
    let acquired = false;
    try {
      const result = await client.query<{ acquired: boolean }>(
        'SELECT pg_try_advisory_lock($1) AS acquired',
        [lockKey],
      );
      acquired = result.rows[0]?.acquired === true;
      if (!acquired) return { acquired: false };
      try {
        return { acquired: true, value: await task() };
      } finally {
        await client.query('SELECT pg_advisory_unlock($1)', [lockKey]);
      }
    } finally {
      await client.end();
    }
  }
}
