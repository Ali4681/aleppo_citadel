import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PriorityModule } from '../priority/priority.module.js';
import { AssetsController, MapController } from './assets.controller.js';
import { AssetsService } from './assets.service.js';

@Module({ imports: [PrismaModule, PriorityModule], controllers: [AssetsController, MapController], providers: [AssetsService], exports: [AssetsService] })
export class AssetsModule {}
