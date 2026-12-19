import { Body, Controller, Delete, Get, HttpCode, Ip, Param, ParseUUIDPipe, Patch, Post, Query, Req, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentActor, Requires, RequiresAny, requestActor, type Actor } from '../access/access.js';
import {
  ApproveAssessmentDto,
  AssessmentCountsQueryDto,
  AssessmentQueryDto,
  CreateAssessmentDto,
  RejectAssessmentDto,
  UpdateAssessmentDto,
  UploadPhotoDto,
} from './assessments.dto.js';
import { EstimatePreviewDto } from '../estimate/estimate.dto.js';
import { AssessmentsService } from './assessments.service.js';
import { AssessmentPhotosService, MAX_PHOTO_BYTES, type UploadedFile as PhotoFile } from './assessment-photos.service.js';

const uuid = new ParseUUIDPipe();

@ApiTags('Assessments')
@ApiBearerAuth()
@Controller('assessments')
export class AssessmentsController {
  constructor(
    private readonly assessments: AssessmentsService,
    private readonly photos: AssessmentPhotosService,
  ) {}

  @Get()
  @RequiresAny('assessments.submit', 'edits.submit', 'assessments.approve')
  @ApiOperation({ summary: 'Reviewers: the queue for their neighbourhoods (kind=DATA_EDIT for data edits). Field engineers and data editors: their own' })
  list(@Query() query: AssessmentQueryDto, @CurrentActor() actor: Actor) {
    return this.assessments.list(query, actor);
  }

  @Get('counts')
  @RequiresAny('assessments.submit', 'edits.submit', 'assessments.approve')
  counts(@Query() query: AssessmentCountsQueryDto, @CurrentActor() actor: Actor) {
    return this.assessments.counts(actor, query.kind);
  }

  @Get(':id')
  @RequiresAny('assessments.submit', 'edits.submit', 'assessments.approve')
  get(@Param('id', uuid) id: string, @CurrentActor() actor: Actor) {
    return this.assessments.get(id, actor);
  }

  @Get(':id/estimate')
  @RequiresAny('assessments.submit', 'assessments.approve', 'costs.edit')
  @ApiOperation({ summary: 'The repair-cost estimate of an assessment (stored once submitted; live for your own draft)' })
  estimate(@Param('id', uuid) id: string, @CurrentActor() actor: Actor) {
    return this.assessments.estimate(id, {}, actor);
  }

  @Post(':id/estimate')
  @HttpCode(200)
  @Requires('assessments.submit')
  @ApiOperation({ summary: 'Preview the estimate of your own draft with the values on the phone now (not saved)' })
  previewEstimate(@Param('id', uuid) id: string, @Body() dto: EstimatePreviewDto, @CurrentActor() actor: Actor) {
    return this.assessments.estimate(id, dto, actor);
  }

  @Post()
  @RequiresAny('assessments.submit', 'edits.submit')
  @ApiOperation({
    summary:
      'Start an assessment (kind DAMAGE, assessments.submit) or a data edit (kind DATA_EDIT, edits.submit) of a record in your neighbourhoods; a second data edit of the same record goes into your open draft',
  })
  create(@Body() dto: CreateAssessmentDto, @CurrentActor() actor: Actor, @Req() req: Request, @Ip() ip: string) {
    return this.assessments.create(dto, actor, requestActor(actor, req, ip));
  }

  @Patch(':id')
  @RequiresAny('assessments.submit', 'edits.submit')
  @ApiOperation({ summary: 'Edit your own draft or rejected assessment or data edit' })
  update(@Param('id', uuid) id: string, @Body() dto: UpdateAssessmentDto, @CurrentActor() actor: Actor, @Req() req: Request, @Ip() ip: string) {
    return this.assessments.update(id, dto, actor, requestActor(actor, req, ip));
  }

  @Post(':id/submit')
  @HttpCode(200)
  @RequiresAny('assessments.submit', 'edits.submit')
  submit(@Param('id', uuid) id: string, @CurrentActor() actor: Actor, @Req() req: Request, @Ip() ip: string) {
    return this.assessments.submit(id, actor, requestActor(actor, req, ip));
  }

  @Post(':id/photos')
  @Requires('assessments.submit')
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(FileInterceptor('photo', { limits: { fileSize: MAX_PHOTO_BYTES, files: 1, fields: 4 } }))
  @ApiOperation({
    summary: 'Add a photo (multipart "photo", JPEG/PNG/WebP/HEIC) to your draft or rejected assessment; it is classified when the damage model is loaded',
  })
  uploadPhoto(@Param('id', uuid) id: string, @UploadedFile() file: PhotoFile | undefined, @Body() dto: UploadPhotoDto, @CurrentActor() actor: Actor) {
    return this.photos.upload(id, file, dto.clientId, actor);
  }

  @Delete(':id/photos/:photoId')
  @Requires('assessments.submit')
  @ApiOperation({ summary: 'Remove a photo from your draft or rejected assessment' })
  removePhoto(@Param('id', uuid) id: string, @Param('photoId', uuid) photoId: string, @CurrentActor() actor: Actor) {
    return this.photos.remove(id, photoId, actor);
  }

  @Delete(':id')
  @RequiresAny('assessments.submit', 'edits.submit')
  @ApiOperation({ summary: 'Discard your own draft' })
  discard(@Param('id', uuid) id: string, @CurrentActor() actor: Actor) {
    return this.assessments.discard(id, actor);
  }

  @Post(':id/approve')
  @HttpCode(200)
  @Requires('assessments.approve')
  @ApiOperation({ summary: 'Approve: the proposed changes are applied to the record (force: approve a data edit whose record changed since submission)' })
  approve(@Param('id', uuid) id: string, @Body() dto: ApproveAssessmentDto, @CurrentActor() actor: Actor, @Req() req: Request, @Ip() ip: string) {
    return this.assessments.approve(id, actor, requestActor(actor, req, ip), dto);
  }

  @Post(':id/reject')
  @HttpCode(200)
  @Requires('assessments.approve')
  @ApiOperation({ summary: 'Reject with a reason; the author can edit and resubmit' })
  reject(@Param('id', uuid) id: string, @Body() dto: RejectAssessmentDto, @CurrentActor() actor: Actor, @Req() req: Request, @Ip() ip: string) {
    return this.assessments.reject(id, dto, actor, requestActor(actor, req, ip));
  }
}
