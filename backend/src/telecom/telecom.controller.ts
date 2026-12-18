import { Body, Controller, Delete, Get, HttpCode, Ip, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentActor, Requires, requestActor, type Actor } from '../access/access.js';
import { CoverageBuildingQueryDto, CoverageQueryDto, CoverageSettingsDto, CoverageWhatIfDto, CreateTowerDto, TowerQueryDto, UpdateTowerDto } from './telecom.dto.js';
import { CoverageService } from './coverage.service.js';
import { TowersService } from './towers.service.js';

/**
 * Telecom towers (MTN and Syriatel) and the coverage ESTIMATE from a propagation model (not field measurement).
 * Every route needs towers.view and the telecommunications network (checked in the services as well).
 */
@ApiTags('Telecom')
@ApiBearerAuth()
@Controller('telecom')
export class TelecomController {
  constructor(private readonly towers: TowersService, private readonly coverage: CoverageService) {}

  @Get('towers') @Requires('towers.view') @ApiOperation({ summary: 'Towers matching the filters (operator, technology, status), with counts per operator' })
  list(@Query() query: TowerQueryDto, @CurrentActor() actor: Actor) { return this.towers.list(query, actor); }

  @Get('towers/:id') @Requires('towers.view') @ApiOperation({ summary: 'One tower' })
  get(@Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor) { return this.towers.get(id, actor); }

  @Post('towers') @Requires('towers.edit') @ApiOperation({ summary: 'Add a tower (written to the change log; recomputes the coverage)' })
  create(@Body() dto: CreateTowerDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) { return this.towers.create(dto, actor, requestActor(actor, request, ip)); }

  @Patch('towers/:id') @Requires('towers.edit') @ApiOperation({ summary: 'Edit, move or change the status of a tower (written to the change log; recomputes the coverage)' })
  update(@Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateTowerDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) { return this.towers.update(id, dto, actor, requestActor(actor, request, ip)); }

  @Delete('towers/:id') @Requires('towers.edit', 'records.delete') @ApiOperation({ summary: 'Delete a tower (soft delete, restorable)' })
  remove(@Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) { return this.towers.remove(id, actor, requestActor(actor, request, ip)); }

  @Post('towers/:id/restore') @HttpCode(200) @Requires('towers.edit', 'records.delete') @ApiOperation({ summary: 'Restore a deleted tower' })
  restore(@Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) { return this.towers.restore(id, actor, requestActor(actor, request, ip)); }

  @Get('coverage') @Requires('towers.view') @ApiOperation({ summary: 'The coverage grid: best server per operator × technology (Int8 dBm, base64) and the level thresholds' })
  grid(@Query() query: CoverageQueryDto, @CurrentActor() actor: Actor) { return this.coverage.coverage(actor, query.operator); }

  @Get('coverage/buildings') @Requires('towers.view') @ApiOperation({ summary: 'Buildings per coverage level for every operator × technology choice' })
  buildingCounts(@CurrentActor() actor: Actor) { return this.coverage.buildingCounts(actor); }

  @Get('coverage/building') @Requires('towers.view') @ApiOperation({ summary: 'The same, found by the building\'s external ID (the 3D map knows only that for people who cannot see building records)' })
  buildingByExternalId(@Query() query: CoverageBuildingQueryDto, @CurrentActor() actor: Actor) { return this.coverage.buildingByExternalId(query.externalId, actor); }

  @Get('coverage/buildings/:id') @Requires('towers.view') @ApiOperation({ summary: 'A building\'s coverage level per operator and technology (at its centroid)' })
  building(@Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor) { return this.coverage.building(id, actor); }

  @Post('coverage/what-if') @HttpCode(200) @Requires('towers.view') @ApiOperation({ summary: 'Switch towers off (nothing is saved) and see the coverage left and the buildings that drop a level' })
  whatIf(@Body() dto: CoverageWhatIfDto, @CurrentActor() actor: Actor) { return this.coverage.whatIf(dto.towerIds, actor, { operator: dto.operator ?? 'BOTH', technology: dto.technology ?? 'BEST' }); }

  @Get('coverage/settings') @Requires('towers.view') @ApiOperation({ summary: 'Grid size, propagation parameters and thresholds per technology' })
  settings(@CurrentActor() actor: Actor) { return this.coverage.settings(actor); }

  @Patch('coverage/settings') @Requires('settings.manage', 'towers.view') @ApiOperation({ summary: 'Change the coverage settings (written to the change log; recomputes the coverage)' })
  saveSettings(@Body() dto: CoverageSettingsDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) { return this.coverage.saveSettings(dto, actor, { ipAddress: ip, userAgent: request.get('user-agent') }); }
}
