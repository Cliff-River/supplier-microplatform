import { PrismaService } from '../src/prisma/prisma.service.js';
import { findOrphans } from '../src/storage/orphan-checks.js';

const prisma = new PrismaService();
try {
  await prisma.onModuleInit();
  const report = await findOrphans(prisma);
  console.log(JSON.stringify(report, null, 2));
  if (report.total > 0) process.exitCode = 1;
} finally {
  await prisma.onModuleDestroy();
}
