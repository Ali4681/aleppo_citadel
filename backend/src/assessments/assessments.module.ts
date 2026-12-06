import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AssetsModule } from '../assets/assets.module.js';
import { PriorityModule } from '../priority/priority.module.js';
import { AiModule } from '../ai/ai.module.js';
import { EstimateModule } from '../estimate/estimate.module.js';
import { AssessmentPhotosService } from './assessment-photos.service.js';
import { AssessmentsController } from './assessments.controller.js';
import { AssessmentsService } from './assessments.service.js';

@Module({ imports: [PrismaModule, AssetsModule, PriorityModule, AiModule, EstimateModule], controllers: [AssessmentsController], providers: [AssessmentsService, AssessmentPhotosService] })
export class AssessmentsModule {}
