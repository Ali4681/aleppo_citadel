import { Body, Controller, Delete, Get, HttpCode, Ip, Param, ParseUUIDPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentActor, Requires, RequiresAny, requestActor, type Actor } from '../access/access.js';
import { AssessmentQueryDto, CreateAssessmentDto, RejectAssessmentDto, UpdateAssessmentDto } from './assessments.dto.js';
import { AssessmentsService } from './assessments.service.js';

const uuid = new ParseUUIDPipe();

@ApiTags('Assessments')
@ApiBearerAuth()
@Controller('assessments')
export class AssessmentsController {
  constructor(private readonly assessments: AssessmentsService) {}

  @Get() @RequiresAny('assessments.submit', 'assessments.approve')
  @ApiOperation({ summary: 'Reviewers: the queue for their neighbourhoods. Field engineers: their own submissions' })
  list(@Query() query: AssessmentQueryDto, @CurrentActor() actor: Actor) { return this.assessments.list(query, actor); }

  @Get('counts') @RequiresAny('assessments.submit', 'assessments.approve')
  counts(@CurrentActor() actor: Actor) { return this.assessments.counts(actor); }

  @Get(':id') @RequiresAny('assessments.submit', 'assessments.approve')
  get(@Param('id', uuid) id: string, @CurrentActor() actor: Actor) { return this.assessments.get(id, actor); }

  @Post() @Requires('assessments.submit') @ApiOperation({ summary: 'Start an assessment of a record in your neighbourhoods (draft, or submit at once)' })
  create(@Body() dto: CreateAssessmentDto, @CurrentActor() actor: Actor, @Req() req: Request, @Ip() ip: string) { return this.assessments.create(dto, actor, requestActor(actor, req, ip)); }

  @Patch(':id') @Requires('assessments.submit') @ApiOperation({ summary: 'Edit your own draft or rejected assessment' })
  update(@Param('id', uuid) id: string, @Body() dto: UpdateAssessmentDto, @CurrentActor() actor: Actor, @Req() req: Request, @Ip() ip: string) { return this.assessments.update(id, dto, actor, requestActor(actor, req, ip)); }

  @Post(':id/submit') @HttpCode(200) @Requires('assessments.submit')
  submit(@Param('id', uuid) id: string, @CurrentActor() actor: Actor, @Req() req: Request, @Ip() ip: string) { return this.assessments.submit(id, actor, requestActor(actor, req, ip)); }

  @Delete(':id') @Requires('assessments.submit') @ApiOperation({ summary: 'Discard your own draft' })
  discard(@Param('id', uuid) id: string, @CurrentActor() actor: Actor) { return this.assessments.discard(id, actor); }

  @Post(':id/approve') @HttpCode(200) @Requires('assessments.approve') @ApiOperation({ summary: 'Approve: the proposed changes are applied to the record' })
  approve(@Param('id', uuid) id: string, @CurrentActor() actor: Actor, @Req() req: Request, @Ip() ip: string) { return this.assessments.approve(id, actor, requestActor(actor, req, ip)); }

  @Post(':id/reject') @HttpCode(200) @Requires('assessments.approve') @ApiOperation({ summary: 'Reject with a reason; the author can edit and resubmit' })
  reject(@Param('id', uuid) id: string, @Body() dto: RejectAssessmentDto, @CurrentActor() actor: Actor, @Req() req: Request, @Ip() ip: string) { return this.assessments.reject(id, dto, actor, requestActor(actor, req, ip)); }
}
