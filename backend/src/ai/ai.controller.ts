import { Body, Controller, Get, Ip, NotFoundException, Param, ParseUUIDPipe, Patch, Query, Req, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { existsSync } from 'node:fs';
import { CurrentActor, Public, Requires, RequiresAny, type Actor } from '../access/access.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { GateRejectionQueryDto, GateThresholdDto } from './ai.dto.js';
import { AiService } from './ai.service.js';
import { BuildingGateService } from './building-gate.service.js';
import { PhotoStorageService } from './photo-storage.service.js';

@ApiTags('AI')
@ApiBearerAuth()
@Controller('ai')
export class AiController {
  constructor(
    private readonly ai: AiService,
    private readonly gate: BuildingGateService,
  ) {}

  @Get('status')
  @RequiresAny('assessments.submit', 'assessments.approve', 'settings.manage')
  @ApiOperation({ summary: 'Whether the damage classifier is loaded: { available, modelVersion, classes, heatmap, gate: { available, threshold } }' })
  status() {
    return { ...this.ai.status(), gate: this.gate.status() };
  }

  @Get('gate')
  @RequiresAny('settings.manage', 'assessments.submit', 'assessments.approve')
  @ApiOperation({ summary: 'The building gate: loaded or not, threshold, default, prompts, who changed it last' })
  gateDetails() {
    return this.gate.details();
  }

  @Patch('gate')
  @Requires('settings.manage')
  @ApiOperation({ summary: 'Change the building gate threshold (0.05–0.95, written to the change log; applies to the next upload)' })
  saveGate(@Body() dto: GateThresholdDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.gate.saveThreshold(dto.threshold, actor, { ipAddress: ip, userAgent: request.get('user-agent') });
  }

  @Get('gate/rejections')
  @Requires('settings.manage')
  @ApiOperation({ summary: 'Photos the building gate refused, newest first (who, when, score, why; the images are not kept)' })
  gateRejections(@Query() query: GateRejectionQueryDto) {
    return this.gate.rejections(query);
  }
}

/**
 * Assessment photos and heatmaps. The link itself is the credential: it is signed by the server and expires, and it
 * is only handed out by GET /assessments/:id (and the photo endpoints) after their access and area checks.
 */
@ApiTags('AI')
@Controller('files')
export class FilesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PhotoStorageService,
  ) {}

  @Get('assessment-photos/:id/:kind')
  @Public()
  @SkipThrottle()
  @ApiOperation({ summary: 'A photo or its heatmap overlay, through a signed link from the assessment endpoints' })
  async photo(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('kind') kind: string,
    @Query('exp') exp: string | undefined,
    @Query('sig') sig: string | undefined,
    @Res() response: Response,
  ) {
    if (!this.storage.verify(id, kind, exp, sig)) throw new NotFoundException('Photo not found.');
    const photo = await this.prisma.assessmentPhoto.findUnique({ where: { id }, select: { filePath: true, heatmapPath: true } });
    const path = kind === 'heatmap' ? photo?.heatmapPath : photo?.filePath;
    const absolute = path ? this.storage.absolute(path) : null;
    if (!absolute || !existsSync(absolute)) throw new NotFoundException('Photo not found.');
    response.setHeader('Cache-Control', 'private, max-age=3600');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.type(kind === 'heatmap' ? 'image/png' : 'image/jpeg');
    response.sendFile(absolute);
  }
}
