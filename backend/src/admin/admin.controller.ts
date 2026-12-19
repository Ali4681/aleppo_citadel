import { Body, Controller, Delete, Get, HttpCode, Ip, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentActor, Requires, RequiresAny, SignedIn, type Actor } from '../access/access.js';
import { SecurityLogService } from '../security/security-log.service.js';
import {
  CreateUserDto,
  NeighborhoodDto,
  ResetPasswordDto,
  RoleDto,
  SecurityQueryDto,
  SettingsDto,
  UpdateNeighborhoodDto,
  UpdateRoleDto,
  UpdateUserDto,
} from './admin.dto.js';
import { AdminService } from './admin.service.js';

const context = (request: Request, ip: string) => ({ ipAddress: ip, userAgent: request.get('user-agent') });
const uuid = new ParseUUIDPipe({ version: undefined });

@ApiTags('Administration')
@ApiBearerAuth()
@Controller('admin')
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly security: SecurityLogService,
  ) {}

  @Get('users')
  @Requires('users.manage')
  @ApiOperation({ summary: 'Every account with its roles, neighbourhoods and lock state' })
  users() {
    return this.admin.listUsers();
  }

  @Post('users')
  @Requires('users.manage')
  @ApiOperation({ summary: 'Create an account (asks for a new password at first sign-in by default)' })
  createUser(@Body() dto: CreateUserDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.admin.createUser(dto, actor, context(request, ip));
  }

  @Patch('users/:id')
  @Requires('users.manage')
  @ApiOperation({ summary: 'Rename an account, change its roles or neighbourhoods' })
  updateUser(@Param('id', uuid) id: string, @Body() dto: UpdateUserDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.admin.updateUser(id, dto, actor, context(request, ip));
  }

  @Post('users/:id/suspend')
  @HttpCode(200)
  @Requires('users.manage')
  suspend(@Param('id', uuid) id: string, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.admin.setActive(id, false, actor, context(request, ip));
  }

  @Post('users/:id/reactivate')
  @HttpCode(200)
  @Requires('users.manage')
  reactivate(@Param('id', uuid) id: string, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.admin.setActive(id, true, actor, context(request, ip));
  }

  @Post('users/:id/reset-password')
  @HttpCode(200)
  @Requires('users.manage')
  @ApiOperation({ summary: 'Set a temporary password; it is returned once and must be changed at sign-in' })
  resetPassword(@Param('id', uuid) id: string, @Body() dto: ResetPasswordDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.admin.resetPassword(id, dto, actor, context(request, ip));
  }

  @Post('users/:id/unlock')
  @HttpCode(200)
  @Requires('users.manage')
  unlock(@Param('id', uuid) id: string, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.admin.unlock(id, actor, context(request, ip));
  }

  @Get('permissions')
  @RequiresAny('roles.manage', 'users.manage')
  @ApiOperation({ summary: 'The permission catalog, grouped by area' })
  permissions() {
    return this.admin.permissions();
  }

  @Get('roles')
  @RequiresAny('roles.manage', 'users.manage')
  roles() {
    return this.admin.listRoles();
  }

  @Post('roles')
  @Requires('roles.manage')
  createRole(@Body() dto: RoleDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.admin.createRole(dto, actor, context(request, ip));
  }

  @Patch('roles/:id')
  @Requires('roles.manage')
  updateRole(@Param('id', uuid) id: string, @Body() dto: UpdateRoleDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.admin.updateRole(id, dto, actor, context(request, ip));
  }

  @Delete('roles/:id')
  @Requires('roles.manage')
  deleteRole(@Param('id', uuid) id: string, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.admin.deleteRole(id, actor, context(request, ip));
  }

  @Post('neighborhoods')
  @Requires('settings.manage')
  createNeighborhood(@Body() dto: NeighborhoodDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.admin.createNeighborhood(dto, actor, context(request, ip));
  }

  @Patch('neighborhoods/:id')
  @Requires('settings.manage')
  updateNeighborhood(
    @Param('id', uuid) id: string,
    @Body() dto: UpdateNeighborhoodDto,
    @CurrentActor() actor: Actor,
    @Req() request: Request,
    @Ip() ip: string,
  ) {
    return this.admin.updateNeighborhood(id, dto, actor, context(request, ip));
  }

  @Delete('neighborhoods/:id')
  @Requires('settings.manage')
  deleteNeighborhood(@Param('id', uuid) id: string, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.admin.deleteNeighborhood(id, actor, context(request, ip));
  }

  @Patch('settings')
  @Requires('settings.manage')
  updateSettings(@Body() dto: SettingsDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.admin.updateSettings(dto, actor, context(request, ip));
  }

  @Get('security-events')
  @Requires('security.view')
  @ApiOperation({ summary: 'Security log: sign-ins, lockouts and account administration, newest first' })
  securityEvents(@Query() query: SecurityQueryDto) {
    return this.security.list(query);
  }
}

/** Reference data every signed-in page may need. */
@ApiTags('Reference')
@ApiBearerAuth()
@Controller()
export class ReferenceController {
  constructor(private readonly admin: AdminService) {}

  @Get('neighborhoods')
  @SignedIn()
  @ApiOperation({ summary: 'Neighbourhoods: all of them for administrators, otherwise the ones you work in' })
  neighborhoods(@CurrentActor() actor: Actor) {
    return this.admin.neighborhoods(actor);
  }

  @Get('settings')
  @SignedIn()
  @ApiOperation({ summary: 'System settings and the security policy' })
  settings() {
    return this.admin.settings();
  }
}
