import { Body, Controller, Get, HttpCode, Ip, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentActor, Public, SignedIn, type Actor } from '../access/access.js';
import { AuthService } from './auth.service.js';
import { LoginDto } from './auth.dto.js';

@ApiTags('Authentication')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  // The account lockout (5 wrong passwords → 15 minutes) is the real limit; the throttle only stops floods.
  @Post('login')
  @Public()
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Sign in; five wrong passwords lock the account for fifteen minutes' })
  login(@Body() dto: LoginDto, @Req() request: Request, @Ip() ip: string) {
    return this.auth.login(dto, { ipAddress: ip, userAgent: request.get('user-agent') });
  }

  @Get('me')
  @SignedIn({ duringPasswordChange: true })
  @ApiBearerAuth()
  @ApiOperation({ summary: 'The signed-in account: roles, permissions, neighbourhoods and landing page' })
  me(@CurrentActor() actor: Actor) {
    return actor;
  }
}
