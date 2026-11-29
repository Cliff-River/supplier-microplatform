import { Module } from '@nestjs/common';
import {
  SupplierAccountsController,
  SuppliersController,
} from './suppliers.controller.js';
import { SuppliersService } from './suppliers.service.js';
import { CodeService } from '../../common/utils/codes.js';

@Module({
  controllers: [SuppliersController, SupplierAccountsController],
  providers: [SuppliersService, CodeService],
  exports: [SuppliersService],
})
export class SuppliersModule {}
