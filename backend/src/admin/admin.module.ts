import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { PriorityModule } from '../priority/priority.module.js';
import { AdminController, ReferenceController } from './admin.controller.js';
import { AdminService } from './admin.service.js';

@Module({ imports: [PrismaModule, PriorityModule], controllers: [AdminController, ReferenceController], providers: [AdminService], exports: [AdminService] })
export class AdminModule {}
