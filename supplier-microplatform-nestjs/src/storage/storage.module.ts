import { Global, Module } from '@nestjs/common';
import { StorageService } from './storage.service.js';
import { AttachmentCleanupService } from './attachment-cleanup.service.js';
import { FilesController } from './files.controller.js';
import { DatabaseLockService } from '../common/locks/database-lock.service.js';
import { OrphanCheckService } from './orphan-check.service.js';

@Global()
@Module({
  controllers: [FilesController],
  providers: [
    StorageService,
    AttachmentCleanupService,
    DatabaseLockService,
    OrphanCheckService,
  ],
  exports: [StorageService],
})
export class StorageModule {}
