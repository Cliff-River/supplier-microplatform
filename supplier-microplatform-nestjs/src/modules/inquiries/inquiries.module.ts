import { Module } from '@nestjs/common';
import {
  InquiriesController,
  ProjectInquiriesController,
  SupplierInquiryController,
} from './inquiries.controller.js';
import { InquiriesService } from './inquiries.service.js';
import { InquirySchedulerService } from './inquiry-scheduler.service.js';
import { CodeService } from '../../common/utils/codes.js';
import { DatabaseLockService } from '../../common/locks/database-lock.service.js';

@Module({
  controllers: [
    InquiriesController,
    ProjectInquiriesController,
    SupplierInquiryController,
  ],
  providers: [InquiriesService, InquirySchedulerService, CodeService, DatabaseLockService],
  exports: [InquiriesService],
})
export class InquiriesModule {}
