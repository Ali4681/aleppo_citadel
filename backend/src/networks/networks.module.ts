import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { NetworksController } from './networks.controller.js';
import { NetworksService } from './networks.service.js';
import { OutageController } from './outage/outage.controller.js';
import { OutageService } from './outage/outage.service.js';

@Module({ imports: [PrismaModule], controllers: [NetworksController, OutageController], providers: [NetworksService, OutageService], exports: [OutageService] })
export class NetworksModule {}
