import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { EstimateController } from './estimate.controller.js';
import { EstimateService } from './estimate.service.js';

@Module({ imports: [PrismaModule], controllers: [EstimateController], providers: [EstimateService], exports: [EstimateService] })
export class EstimateModule {}
