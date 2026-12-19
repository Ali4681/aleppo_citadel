import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { ExportDataService } from './export-data.js';
import { ExportsController } from './exports.controller.js';
import { ExportsService } from './exports.service.js';

@Module({
  imports: [PrismaModule],
  controllers: [ExportsController],
  providers: [ExportDataService, ExportsService],
})
export class ExportsModule {}
