import { Body, Controller, Delete, Get, Header, Ip, Param, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentActor, Requires, RequiresAny, requestActor, type Actor } from '../access/access.js';
import {
  AuditQueryDto,
  CreateBuildingDto,
  CreateNetworkDto,
  CreateNetworkNodeDto,
  CreateNetworkSegmentDto,
  CreateRoadDto,
  DashboardQueryDto,
  MapQueryDto,
  PageQueryDto,
  UpdateBuildingDto,
  UpdateNetworkDto,
  UpdateNetworkNodeDto,
  UpdateNetworkSegmentDto,
  UpdateRoadDto,
  WorklistQueryDto,
} from './assets.dto.js';
import { AssetsService } from './assets.service.js';

/**
 * City assets. Every route names its permission; lists, records, counts and exports are limited to the actor's
 * neighbourhoods in the service. Deleting and restoring needs records.delete. A building PATCH also accepts the
 * cost estimator's and the heritage specialist's permissions, limited to their fields (see assertBuildingFields).
 */
@ApiTags('Assets')
@ApiBearerAuth()
@Controller('assets')
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Get('summary')
  @RequiresAny('dashboard.view', 'buildings.view', 'roads.view', 'networks.view')
  @ApiOperation({ summary: 'Counts of active assets in your neighbourhoods' })
  summary(@CurrentActor() actor: Actor) {
    return this.assets.summary(actor);
  }

  @Get('dashboard')
  @Requires('dashboard.view')
  @ApiOperation({ summary: 'Dashboard: KPIs, damage, districts, uses, costs, network counts and pending approvals, counted in SQL for your neighbourhoods' })
  dashboard(@CurrentActor() actor: Actor, @Query() query: DashboardQueryDto) {
    return this.assets.dashboard(actor, query.includePending);
  }

  @Get('worklists/costs')
  @Requires('costs.edit')
  @ApiOperation({ summary: 'Damaged buildings that have no repair cost yet, and the cost totals' })
  costWorklist(@CurrentActor() actor: Actor, @Query() query: WorklistQueryDto) {
    return this.assets.costWorklist(actor, query.page, query.limit);
  }

  @Get('worklists/heritage')
  @Requires('heritage.edit')
  @ApiOperation({ summary: 'Protected buildings, or protected buildings missing heritage fields' })
  heritageWorklist(@CurrentActor() actor: Actor, @Query() query: WorklistQueryDto) {
    return this.assets.heritageWorklist(actor, query.filter ?? 'protected', query.page, query.limit);
  }

  @Get('export/buildings.csv')
  @Requires('export')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="aleppo-buildings.csv"')
  @ApiOperation({ summary: 'Download the buildings register as CSV (UTF-8 with BOM)' })
  exportBuildings(@CurrentActor() actor: Actor) {
    return this.assets.exportBuildingsCsv(actor);
  }

  @Get('export/costs.csv')
  @RequiresAny('export', 'export.costs')
  @Header('Content-Type', 'text/csv; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="aleppo-repair-costs.csv"')
  @ApiOperation({ summary: 'Download the repair cost report as CSV' })
  exportCosts(@CurrentActor() actor: Actor) {
    return this.assets.exportCostsCsv(actor);
  }

  @Get('geojson')
  @Requires('export')
  @Header('Content-Type', 'application/geo+json; charset=utf-8')
  @ApiOperation({ summary: 'Every active asset in your neighbourhoods as one GeoJSON FeatureCollection' })
  geojson(@CurrentActor() actor: Actor) {
    return this.assets.geojson(actor);
  }

  // Declared before the ':id' routes so that "facets" is never read as an id.
  @Get('buildings/facets') @Requires('buildings.view') buildingFacets(@CurrentActor() actor: Actor, @Query('search') search?: string) {
    return this.assets.facets('buildings', actor, search?.slice(0, 180));
  }
  @Get('roads/facets') @Requires('roads.view') roadFacets(@CurrentActor() actor: Actor, @Query('search') search?: string) {
    return this.assets.facets('roads', actor, search?.slice(0, 180));
  }
  @Get('networks/facets') @Requires('networks.view') networkFacets(@CurrentActor() actor: Actor, @Query('search') search?: string) {
    return this.assets.facets('networks', actor, search?.slice(0, 180));
  }

  @Get('buildings') @Requires('buildings.view') listBuildings(@Query() query: PageQueryDto, @CurrentActor() actor: Actor) {
    return this.assets.listBuildings(query, actor);
  }
  @Get('buildings/lookup') @Requires('buildings.view') lookupBuilding(@Query('externalId') externalId: string, @CurrentActor() actor: Actor) {
    return this.assets.getBuildingByExternalId(String(externalId ?? ''), actor);
  }
  @Get('buildings/:id') @Requires('buildings.view') getBuilding(@Param('id') id: string, @CurrentActor() actor: Actor) {
    return this.assets.getBuilding(id, actor);
  }
  @Post('buildings') @Requires('buildings.edit') createBuilding(
    @Body() dto: CreateBuildingDto,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.createBuilding(dto, actor, requestActor(actor, req, ip));
  }
  @Patch('buildings/:id') @RequiresAny('buildings.edit', 'costs.edit', 'heritage.edit') updateBuilding(
    @Param('id') id: string,
    @Body() dto: UpdateBuildingDto,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.updateBuilding(id, dto, actor, requestActor(actor, req, ip));
  }
  @Delete('buildings/:id') @Requires('records.delete') deleteBuilding(
    @Param('id') id: string,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.deleteBuilding(id, actor, requestActor(actor, req, ip));
  }
  @Patch('buildings/:id/restore') @Requires('records.delete') restoreBuilding(
    @Param('id') id: string,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.restoreBuilding(id, actor, requestActor(actor, req, ip));
  }

  @Get('roads') @Requires('roads.view') listRoads(@Query() query: PageQueryDto, @CurrentActor() actor: Actor) {
    return this.assets.listRoads(query, actor);
  }
  /** A road's closures (active first, then history), with who proposed and approved each and whether one is overdue. */
  @Get('roads/:id/closures') @Requires('roads.view') roadClosures(@Param('id') id: string, @CurrentActor() actor: Actor) {
    return this.assets.roadClosures(id, actor);
  }
  /** A road's two ends: whether each touches another road, and its dead ends (the 3D map's end menu). */
  @Get('roads/:id/ends') @Requires('roads.view') roadEnds(@Param('id') id: string, @CurrentActor() actor: Actor) {
    return this.assets.roadEnds(id, actor);
  }
  @Get('roads/lookup') @Requires('roads.view') lookupRoad(@Query('externalId') externalId: string, @CurrentActor() actor: Actor) {
    return this.assets.getRoadByExternalId(String(externalId ?? ''), actor);
  }
  @Get('roads/:id') @Requires('roads.view') getRoad(@Param('id') id: string, @CurrentActor() actor: Actor) {
    return this.assets.getRoad(id, actor);
  }
  @Post('roads') @Requires('roads.edit') createRoad(@Body() dto: CreateRoadDto, @CurrentActor() actor: Actor, @Req() req: Request, @Ip() ip: string) {
    return this.assets.createRoad(dto, actor, requestActor(actor, req, ip));
  }
  @Patch('roads/:id') @Requires('roads.edit') updateRoad(
    @Param('id') id: string,
    @Body() dto: UpdateRoadDto,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.updateRoad(id, dto, actor, requestActor(actor, req, ip));
  }
  @Delete('roads/:id') @Requires('records.delete') deleteRoad(@Param('id') id: string, @CurrentActor() actor: Actor, @Req() req: Request, @Ip() ip: string) {
    return this.assets.deleteRoad(id, actor, requestActor(actor, req, ip));
  }
  @Patch('roads/:id/restore') @Requires('records.delete') restoreRoad(
    @Param('id') id: string,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.restoreRoad(id, actor, requestActor(actor, req, ip));
  }

  @Get('networks') @Requires('networks.view') listNetworks(@Query() query: PageQueryDto, @CurrentActor() actor: Actor) {
    return this.assets.listNetworks(query, actor);
  }
  @Get('networks/:id') @Requires('networks.view') getNetwork(@Param('id') id: string, @CurrentActor() actor: Actor) {
    return this.assets.getNetwork(id, actor);
  }
  @Post('networks') @Requires('networks.edit') createNetwork(
    @Body() dto: CreateNetworkDto,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.createNetwork(dto, actor, requestActor(actor, req, ip));
  }
  @Patch('networks/:id') @Requires('networks.edit') updateNetwork(
    @Param('id') id: string,
    @Body() dto: UpdateNetworkDto,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.updateNetwork(id, dto, actor, requestActor(actor, req, ip));
  }
  @Delete('networks/:id') @Requires('records.delete') deleteNetwork(
    @Param('id') id: string,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.deleteNetwork(id, actor, requestActor(actor, req, ip));
  }
  @Patch('networks/:id/restore') @Requires('records.delete') restoreNetwork(
    @Param('id') id: string,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.restoreNetwork(id, actor, requestActor(actor, req, ip));
  }

  @Get('network-nodes') @Requires('networks.view') listNodes(
    @Query() query: PageQueryDto,
    @CurrentActor() actor: Actor,
    @Query('networkId') networkId?: string,
  ) {
    return this.assets.listNodes(query, actor, networkId);
  }
  @Get('network-nodes/:id') @Requires('networks.view') getNode(@Param('id') id: string, @CurrentActor() actor: Actor) {
    return this.assets.getNode(id, actor);
  }
  @Post('network-nodes') @Requires('networks.edit') createNode(
    @Body() dto: CreateNetworkNodeDto,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.createNode(dto, actor, requestActor(actor, req, ip));
  }
  @Patch('network-nodes/:id') @Requires('networks.edit') updateNode(
    @Param('id') id: string,
    @Body() dto: UpdateNetworkNodeDto,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.updateNode(id, dto, actor, requestActor(actor, req, ip));
  }
  @Delete('network-nodes/:id') @Requires('records.delete') deleteNode(
    @Param('id') id: string,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.deleteNode(id, actor, requestActor(actor, req, ip));
  }
  @Patch('network-nodes/:id/restore') @Requires('records.delete') restoreNode(
    @Param('id') id: string,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.restoreNode(id, actor, requestActor(actor, req, ip));
  }

  @Get('network-segments') @Requires('networks.view') listSegments(
    @Query() query: PageQueryDto,
    @CurrentActor() actor: Actor,
    @Query('networkId') networkId?: string,
  ) {
    return this.assets.listSegments(query, actor, networkId);
  }
  @Get('network-segments/:id') @Requires('networks.view') getSegment(@Param('id') id: string, @CurrentActor() actor: Actor) {
    return this.assets.getSegment(id, actor);
  }
  @Post('network-segments') @Requires('networks.edit') createSegment(
    @Body() dto: CreateNetworkSegmentDto,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.createSegment(dto, actor, requestActor(actor, req, ip));
  }
  @Patch('network-segments/:id') @Requires('networks.edit') updateSegment(
    @Param('id') id: string,
    @Body() dto: UpdateNetworkSegmentDto,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.updateSegment(id, dto, actor, requestActor(actor, req, ip));
  }
  @Delete('network-segments/:id') @Requires('records.delete') deleteSegment(
    @Param('id') id: string,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.deleteSegment(id, actor, requestActor(actor, req, ip));
  }
  @Patch('network-segments/:id/restore') @Requires('records.delete') restoreSegment(
    @Param('id') id: string,
    @CurrentActor() actor: Actor,
    @Req() req: Request,
    @Ip() ip: string,
  ) {
    return this.assets.restoreSegment(id, actor, requestActor(actor, req, ip));
  }

  @Get('audit')
  @RequiresAny('audit.view', 'audit.view_own')
  @ApiOperation({ summary: 'Change log, newest first; audit.view_own sees only its own changes' })
  audit(@Query() query: AuditQueryDto, @CurrentActor() actor: Actor) {
    return this.assets.auditHistory(query, actor);
  }
}

/** The 3D map's overlay of edited buildings and roads. Signed-in only, limited to the actor's neighbourhoods. */
@ApiTags('Map')
@ApiBearerAuth()
@Controller('map')
export class MapController {
  constructor(private readonly assets: AssetsService) {}

  @Get('assets.geojson')
  @Requires('map.view')
  @ApiOperation({ summary: 'Edited buildings and roads within a bounding box; networks come from /networks/geojson' })
  assetsInMap(@Query() query: MapQueryDto, @CurrentActor() actor: Actor) {
    return this.assets.mapGeojson(query.bbox, actor, query.includePending);
  }
}
