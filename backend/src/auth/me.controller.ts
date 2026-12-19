import { Body, Controller, Get, HttpCode, Ip, Patch, Post, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentActor, SignedIn, type Actor } from '../access/access.js';
import { ChangeOwnPasswordDto, UpdateProfileDto } from './auth.dto.js';
import { ProfileService } from './profile.service.js';

/** The signed-in user's own profile. Every account may use it; it only ever touches the caller's record. */
@ApiTags('Profile')
@ApiBearerAuth()
@Controller('me')
export class MeController {
  constructor(private readonly profile: ProfileService) {}

  @Get()
  @SignedIn({ duringPasswordChange: true })
  @ApiOperation({ summary: 'Get your own profile' })
  get(@CurrentActor() actor: Actor) {
    return this.profile.get(actor.id);
  }

  @Patch()
  @SignedIn()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiOperation({ summary: 'Update your own name or e-mail (the e-mail needs your current password); roles cannot be changed here' })
  update(@CurrentActor() actor: Actor, @Body() dto: UpdateProfileDto) {
    return this.profile.update(actor.id, dto);
  }

  @Post('change-password')
  @SignedIn({ duringPasswordChange: true })
  @HttpCode(200)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Change your password; every other session signs out and this one receives a new access token' })
  changePassword(@CurrentActor() actor: Actor, @Body() dto: ChangeOwnPasswordDto, @Req() request: Request, @Ip() ip: string) {
    return this.profile.changePassword(actor, dto, { ipAddress: ip, userAgent: request.get('user-agent') });
  }
}
