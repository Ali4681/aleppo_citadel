import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PriorityController } from './priority.controller.js';
import { PriorityService } from './priority.service.js';

@Module({ imports: [PrismaModule], controllers: [PriorityController], providers: [PriorityService], exports: [PriorityService] })
export class PriorityModule {}
