import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { FieldController } from './field.controller.js';
import { FieldService } from './field.service.js';

@Module({ imports: [PrismaModule], controllers: [FieldController], providers: [FieldService] })
export class FieldModule {}
