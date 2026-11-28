import { Global, Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module.js';
import { AccessGuard } from '../access/access.guard.js';
import { AccessService } from '../access/access.service.js';
import { SecurityLogService } from '../security/security-log.service.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { MeController } from './me.controller.js';
import { ProfileService } from './profile.service.js';

/** Sign-in, sessions, the access guard and the security log; global so every module's routes share one guard. */
@Global()
@Module({
  imports: [PrismaModule],
  controllers: [AuthController, MeController],
  providers: [AccessService, SecurityLogService, AuthService, ProfileService, AccessGuard],
  exports: [AccessService, SecurityLogService, AuthService, AccessGuard],
})
export class AuthModule {}
