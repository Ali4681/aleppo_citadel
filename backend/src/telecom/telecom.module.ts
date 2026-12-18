import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { CoverageService } from './coverage.service.js';
import { TelecomController } from './telecom.controller.js';
import { TowersService } from './towers.service.js';

@Module({ imports: [PrismaModule], controllers: [TelecomController], providers: [CoverageService, TowersService], exports: [CoverageService, TowersService] })
export class TelecomModule {}
