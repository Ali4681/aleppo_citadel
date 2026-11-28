import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AssetsModule } from '../assets/assets.module.js';
import { AssessmentsController } from './assessments.controller.js';
import { AssessmentsService } from './assessments.service.js';

@Module({ imports: [PrismaModule, AssetsModule], controllers: [AssessmentsController], providers: [AssessmentsService] })
export class AssessmentsModule {}
