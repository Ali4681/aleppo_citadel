import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { NetworksController } from './networks.controller.js';
import { NetworksService } from './networks.service.js';

@Module({ imports: [PrismaModule], controllers: [NetworksController], providers: [NetworksService] })
export class NetworksModule {}
