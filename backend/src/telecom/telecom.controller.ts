import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Ip,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiBody, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentActor, Requires, requestActor, type Actor } from '../access/access.js';
import {
  CoverageBuildingQueryDto,
  CoverageQueryDto,
  CoverageSettingsDto,
  CoverageWhatIfDto,
  CreateOperatorDto,
  CreateTowerDto,
  OperatorQueryDto,
  ReassignOperatorDto,
  TowerQueryDto,
  UpdateOperatorDto,
  UpdateTowerDto,
} from './telecom.dto.js';
import { MAX_LOGO_BYTES, OperatorsService } from './operators.service.js';
import { CoverageService } from './coverage.service.js';
import { TowersService } from './towers.service.js';

/**
 * Telecom operators (a managed list), their towers and the coverage ESTIMATE from a propagation model (not field measurement).
 * Every route needs towers.view and the telecommunications network (checked in the services as well).
 */
@ApiTags('Telecom')
@ApiBearerAuth()
@Controller('telecom')
export class TelecomController {
  constructor(
    private readonly towers: TowersService,
    private readonly coverage: CoverageService,
    private readonly operators: OperatorsService,
  ) {}

  @Get('operators')
  @Requires('towers.view')
  @ApiOperation({ summary: 'Operators in their order, with tower counts (deleted ones with includeDeleted and records.delete)' })
  operatorList(@Query() query: OperatorQueryDto, @CurrentActor() actor: Actor) {
    return this.operators.list(query, actor);
  }

  @Post('operators')
  @Requires('operators.manage')
  @ApiOperation({ summary: 'Add an operator (written to the change log)' })
  operatorCreate(@Body() dto: CreateOperatorDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.operators.create(dto, actor, requestActor(actor, request, ip));
  }

  @Patch('operators/:id')
  @Requires('operators.manage')
  @ApiOperation({ summary: 'Edit an operator: names, code, colour, status, order, notes (written to the change log)' })
  operatorUpdate(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateOperatorDto,
    @CurrentActor() actor: Actor,
    @Req() request: Request,
    @Ip() ip: string,
  ) {
    return this.operators.update(id, dto, actor, requestActor(actor, request, ip));
  }

  @Post('operators/:id/logo')
  @HttpCode(200)
  @Requires('operators.manage')
  @UseInterceptors(FileInterceptor('logo', { limits: { fileSize: MAX_LOGO_BYTES, files: 1, fields: 0 } }))
  @ApiConsumes('multipart/form-data')
  @ApiBody({ schema: { type: 'object', required: ['logo'], properties: { logo: { type: 'string', format: 'binary' } } } })
  @ApiOperation({ summary: 'Set the logo (multipart "logo": PNG, JPEG or WebP, at most 200 KB; kept on this server)' })
  operatorLogo(
    @Param('id', new ParseUUIDPipe()) id: string,
    @UploadedFile() file: { buffer: Buffer; size: number } | undefined,
    @CurrentActor() actor: Actor,
    @Req() request: Request,
    @Ip() ip: string,
  ) {
    if (!file) throw new BadRequestException({ message: 'Choose an image.', code: 'LOGO_MISSING' });
    return this.operators.setLogo(id, file, actor, requestActor(actor, request, ip));
  }

  @Delete('operators/:id/logo')
  @Requires('operators.manage')
  @ApiOperation({ summary: 'Remove the logo' })
  operatorLogoRemove(@Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.operators.setLogo(id, null, actor, requestActor(actor, request, ip));
  }

  @Post('operators/:id/reassign')
  @HttpCode(200)
  @Requires('operators.manage')
  @ApiOperation({ summary: 'Move every tower of this operator to another one (before deleting it)' })
  operatorReassign(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ReassignOperatorDto,
    @CurrentActor() actor: Actor,
    @Req() request: Request,
    @Ip() ip: string,
  ) {
    return this.operators.reassign(id, dto.toOperatorId, actor, requestActor(actor, request, ip));
  }

  @Delete('operators/:id')
  @Requires('operators.manage', 'records.delete')
  @ApiOperation({ summary: 'Delete an operator (soft delete; refused while towers use it)' })
  operatorRemove(@Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.operators.remove(id, actor, requestActor(actor, request, ip));
  }

  @Post('operators/:id/restore')
  @HttpCode(200)
  @Requires('operators.manage', 'records.delete')
  @ApiOperation({ summary: 'Restore a deleted operator' })
  operatorRestore(@Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.operators.restore(id, actor, requestActor(actor, request, ip));
  }

  @Get('towers')
  @Requires('towers.view')
  @ApiOperation({ summary: 'Towers matching the filters (operator ids, technology, status), with counts per operator id' })
  list(@Query() query: TowerQueryDto, @CurrentActor() actor: Actor) {
    return this.towers.list(query, actor);
  }

  @Get('towers/:id')
  @Requires('towers.view')
  @ApiOperation({ summary: 'One tower' })
  get(@Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor) {
    return this.towers.get(id, actor);
  }

  @Post('towers')
  @Requires('towers.edit')
  @ApiOperation({ summary: 'Add a tower (written to the change log; recomputes the coverage)' })
  create(@Body() dto: CreateTowerDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.towers.create(dto, actor, requestActor(actor, request, ip));
  }

  @Patch('towers/:id')
  @Requires('towers.edit')
  @ApiOperation({ summary: 'Edit, move or change the status of a tower (written to the change log; recomputes the coverage)' })
  update(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateTowerDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.towers.update(id, dto, actor, requestActor(actor, request, ip));
  }

  @Delete('towers/:id')
  @Requires('towers.edit', 'records.delete')
  @ApiOperation({ summary: 'Delete a tower (soft delete, restorable)' })
  remove(@Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.towers.remove(id, actor, requestActor(actor, request, ip));
  }

  @Post('towers/:id/restore')
  @HttpCode(200)
  @Requires('towers.edit', 'records.delete')
  @ApiOperation({ summary: 'Restore a deleted tower' })
  restore(@Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.towers.restore(id, actor, requestActor(actor, request, ip));
  }

  @Get('coverage')
  @Requires('towers.view')
  @ApiOperation({ summary: 'The coverage grid: best server per operator id × technology (Int8 dBm, base64) and the level thresholds' })
  grid(@Query() query: CoverageQueryDto, @CurrentActor() actor: Actor) {
    return this.coverage.coverage(actor, query.operator);
  }

  @Get('coverage/buildings')
  @Requires('towers.view')
  @ApiOperation({ summary: 'Buildings per coverage level for every operator × technology choice' })
  buildingCounts(@CurrentActor() actor: Actor) {
    return this.coverage.buildingCounts(actor);
  }

  @Get('coverage/building')
  @Requires('towers.view')
  @ApiOperation({ summary: "The same, found by the building's external ID (the 3D map knows only that for people who cannot see building records)" })
  buildingByExternalId(@Query() query: CoverageBuildingQueryDto, @CurrentActor() actor: Actor) {
    return this.coverage.buildingByExternalId(query.externalId, actor);
  }

  @Get('coverage/buildings/:id')
  @Requires('towers.view')
  @ApiOperation({ summary: "A building's coverage level per operator and technology (at its centroid)" })
  building(@Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor) {
    return this.coverage.building(id, actor);
  }

  @Post('coverage/what-if')
  @HttpCode(200)
  @Requires('towers.view')
  @ApiOperation({ summary: 'Switch towers off (nothing is saved) and see the coverage left and the buildings that drop a level' })
  whatIf(@Body() dto: CoverageWhatIfDto, @CurrentActor() actor: Actor) {
    return this.coverage.whatIf(dto.towerIds, actor, { operator: dto.operator ?? 'ALL', technology: dto.technology ?? 'BEST' });
  }

  @Get('coverage/settings')
  @Requires('towers.view')
  @ApiOperation({ summary: 'Grid size, propagation parameters and thresholds per technology' })
  settings(@CurrentActor() actor: Actor) {
    return this.coverage.settings(actor);
  }

  @Patch('coverage/settings')
  @Requires('settings.manage', 'towers.view')
  @ApiOperation({ summary: 'Change the coverage settings (written to the change log; recomputes the coverage)' })
  saveSettings(@Body() dto: CoverageSettingsDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.coverage.saveSettings(dto, actor, { ipAddress: ip, userAgent: request.get('user-agent') });
  }
}
