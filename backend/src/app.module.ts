import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { PrismaModule } from './prisma/prisma.module.js';
import { AssetsModule } from './assets/assets.module.js';
import { AuthModule } from './auth/auth.module.js';
import { AdminModule } from './admin/admin.module.js';
import { AssessmentsModule } from './assessments/assessments.module.js';
import { NetworksModule } from './networks/networks.module.js';
import { AiModule } from './ai/ai.module.js';
import { FieldModule } from './field/field.module.js';
import { EstimateModule } from './estimate/estimate.module.js';
import { TelecomModule } from './telecom/telecom.module.js';
import { ExportsModule } from './exports/exports.module.js';
import { AccessGuard } from './access/access.guard.js';

/** The throttler runs first, then AccessGuard signs every request in and checks its permissions (no anonymous routes). */
@Module({
  imports: [
    PrismaModule,
    AuthModule,
    AdminModule,
    AssetsModule,
    AssessmentsModule,
    NetworksModule,
    AiModule,
    FieldModule,
    EstimateModule,
    TelecomModule,
    ExportsModule,
    ThrottlerModule.forRoot([{ ttl: 60_000, limit: 240 }]),
  ],
  providers: [
    // Registered as a provider and reused, like AccessGuard, so tests can replace it (overrideProvider).
    ThrottlerGuard,
    { provide: APP_GUARD, useExisting: ThrottlerGuard },
    { provide: APP_GUARD, useExisting: AccessGuard },
  ],
})
export class AppModule {}
