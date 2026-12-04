import { Body, Controller, Get, Header, HttpCode, Ip, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentActor, Requires, type Actor } from '../access/access.js';
import { CreateEvaluationDto, EvaluationSampleDto, PriorityConfigDto, PriorityListQueryDto } from './priority.dto.js';
import { PriorityService } from './priority.service.js';

const context = (request: Request, ip: string) => ({ ipAddress: ip, userAgent: request.get('user-agent') });
const uuid = new ParseUUIDPipe({ version: undefined });

/**
 * Intervention priority. Reading the ranking needs dashboard.view (limited to your neighbourhoods); changing the AHP
 * comparisons and the evaluation tool need settings.manage; the CSV needs export. The score suggests an order;
 * people decide.
 */
@ApiTags('Priority')
@ApiBearerAuth()
@Controller('priorities')
export class PriorityController {
  constructor(private readonly priority: PriorityService) {}

  @Get() @Requires('dashboard.view') @ApiOperation({ summary: 'Buildings ranked by intervention priority (AHP-weighted SAW), with each criterion\'s contribution' })
  list(@Query() query: PriorityListQueryDto, @CurrentActor() actor: Actor) { return this.priority.list(actor, query.limit, query.offset); }

  @Get('map') @Requires('dashboard.view') @ApiOperation({ summary: 'Score per building for colouring the 3D map' })
  map(@CurrentActor() actor: Actor) { return this.priority.mapScores(actor); }

  @Get('config') @Requires('dashboard.view') @ApiOperation({ summary: 'The comparisons, weights, consistency ratio and usage table in force' })
  config() { return this.priority.activeConfig().then((config) => ({ ...config, job: this.priority.jobStatus() })); }

  @Get('export/priorities.csv') @Requires('export') @Header('Content-Type', 'text/csv; charset=utf-8') @Header('Content-Disposition', 'attachment; filename="priorities.csv"')
  @ApiOperation({ summary: 'The ranking as CSV (UTF-8 with BOM)' })
  exportCsv(@CurrentActor() actor: Actor) { return this.priority.exportCsv(actor); }

  @Get('buildings/:id') @Requires('dashboard.view') @ApiOperation({ summary: 'One building\'s score, rank and breakdown' })
  building(@Param('id', uuid) id: string, @CurrentActor() actor: Actor) { return this.priority.forBuilding(id, actor); }

  @Patch('config') @Requires('settings.manage') @ApiOperation({ summary: 'Save new comparisons and usage values (refused when CR ≥ 0.10); every score is recomputed in the background' })
  saveConfig(@Body() dto: PriorityConfigDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) { return this.priority.saveConfig(dto, actor, context(request, ip)); }

  @Get('config/history') @Requires('settings.manage') @ApiOperation({ summary: 'Earlier versions of the comparisons, newest first' })
  history() { return this.priority.history(); }

  @Post('recompute') @HttpCode(202) @Requires('settings.manage') @ApiOperation({ summary: 'Recompute every score in the background' })
  recompute() { void this.priority.schedule('manual'); return this.priority.jobStatus(); }

  @Get('evaluations/sample') @Requires('settings.manage') @ApiOperation({ summary: 'A random sample of scored buildings, without their scores, for an expert to rank' })
  sample(@Query() query: EvaluationSampleDto, @CurrentActor() actor: Actor) { return this.priority.sample(actor, query.size); }

  @Get('evaluations') @Requires('settings.manage') @ApiOperation({ summary: 'Saved Precision@10 results, newest first' })
  evaluations() { return this.priority.evaluations(); }

  @Post('evaluations') @Requires('settings.manage') @ApiOperation({ summary: 'Compare the expert\'s top 10 with the system ranking (Precision@10) and save it' })
  evaluate(@Body() dto: CreateEvaluationDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) { return this.priority.evaluate(dto, actor, context(request, ip)); }
}
