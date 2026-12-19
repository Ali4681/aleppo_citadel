import { Body, Controller, Get, HttpCode, Ip, Param, ParseUUIDPipe, Post, Put, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentActor, Requires, RequiresAny, type Actor } from '../../access/access.js';
import { CriticalQueryDto, OutageQueryDto, SourceMarkDto, WhatIfDto } from './outage.dto.js';
import { OutageService } from './outage.service.js';

/**
 * Network outage analysis (networks.view, limited to your neighbourhoods). Read-only: what-if breaks are never saved.
 * The map draws the networks from GET /networks/geojson (nodes carry isSource there).
 */
@ApiTags('Network outage')
@ApiBearerAuth()
@Controller('networks/outage')
export class OutageController {
  constructor(private readonly outage: OutageService) {}

  @Get()
  @Requires('networks.view')
  @ApiOperation({ summary: 'Current outage per network: cut-off nodes, buildings without service, km without service' })
  summary(@CurrentActor() actor: Actor) {
    return this.outage.summary(actor);
  }

  @Get('config')
  @Requires('networks.view')
  @ApiOperation({ summary: 'Source node kinds and sources per network, out-of-service values, building links' })
  config(@CurrentActor() actor: Actor) {
    return this.outage.config(actor);
  }

  @Get('current')
  @Requires('networks.view')
  @ApiOperation({ summary: 'One network now: broken and cut-off parts, flow direction, affected buildings with the cause' })
  current(@Query() query: OutageQueryDto, @CurrentActor() actor: Actor) {
    return this.outage.analyse(query.type, actor);
  }

  @Post('what-if')
  @HttpCode(200)
  @Requires('networks.view')
  @ApiOperation({ summary: 'Break the given segments and nodes (on top of the current damage) and see what loses service; nothing is saved' })
  whatIf(@Body() dto: WhatIfDto, @CurrentActor() actor: Actor) {
    return this.outage.analyse(dto.type, actor, { segmentIds: dto.segmentIds, nodeIds: dto.nodeIds, includeCurrent: dto.includeCurrent });
  }

  @Get('critical')
  @Requires('networks.view')
  @ApiOperation({ summary: 'Bridge segments (Tarjan) ranked by the buildings each alone would cut off' })
  critical(@Query() query: CriticalQueryDto, @CurrentActor() actor: Actor) {
    return this.outage.critical(query.type, actor, query.limit);
  }

  @Get('affected')
  @Requires('networks.view')
  @ApiOperation({ summary: 'Buildings without service on one network now: name, location, use and status only (no damage, costs or heritage)' })
  affected(@Query() query: OutageQueryDto, @CurrentActor() actor: Actor) {
    return this.outage.affected(query.type, actor);
  }

  @Post('what-if/affected')
  @HttpCode(200)
  @Requires('networks.view')
  @ApiOperation({ summary: 'The buildings a what-if would leave without service: name, location, use and status only; nothing is saved' })
  whatIfAffected(@Body() dto: WhatIfDto, @CurrentActor() actor: Actor) {
    return this.outage.affected(dto.type, actor, { segmentIds: dto.segmentIds, nodeIds: dto.nodeIds, includeCurrent: dto.includeCurrent });
  }

  @Get('buildings/:id')
  @Requires('networks.view')
  @ApiOperation({ summary: "A building's service per network now: available, cut off (with the cause) or not linked" })
  building(@Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor) {
    return this.outage.building(id, actor);
  }

  @Put('sources/:nodeId')
  @RequiresAny('networks.edit', 'settings.manage')
  @ApiOperation({ summary: 'Mark or unmark a node as a service source (written to the change log)' })
  markSource(
    @Param('nodeId', new ParseUUIDPipe()) nodeId: string,
    @Body() dto: SourceMarkDto,
    @CurrentActor() actor: Actor,
    @Req() request: Request,
    @Ip() ip: string,
  ) {
    return this.outage.markSource(nodeId, dto.source, actor, { ipAddress: ip, userAgent: request.get('user-agent') });
  }
}
