import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AiController, FilesController } from './ai.controller.js';
import { AiService } from './ai.service.js';
import { BuildingGateService } from './building-gate.service.js';
import { PhotoStorageService } from './photo-storage.service.js';

/** The damage classifier and the building gate (ONNX, in-process) and the assessment photo files with their signed links. */
@Module({
  imports: [PrismaModule],
  controllers: [AiController, FilesController],
  providers: [AiService, BuildingGateService, PhotoStorageService],
  exports: [AiService, BuildingGateService, PhotoStorageService],
})
export class AiModule {}
