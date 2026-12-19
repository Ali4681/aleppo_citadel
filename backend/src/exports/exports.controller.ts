import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, StreamableFile } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { createReadStream } from 'node:fs';
import { CurrentActor, Requires, type Actor } from '../access/access.js';
import { CreateExportDto } from './exports.dto.js';
import { ExportsService } from './exports.service.js';

/**
 * 3D model (GLB, glTF, OBJ) and OpenStreetMap (.osm) exports of the map, limited like every other export: the
 * person's neighbourhoods, their utility networks, approved values unless they approve assessments, and costs, notes
 * and names only with the matching permission. Networks and towers are simulated sample data, and the files say so.
 */
@ApiTags('exports')
@ApiBearerAuth()
@Controller('exports')
export class ExportsController {
  constructor(private readonly exports: ExportsService) {}

  @Post('estimate')
  @HttpCode(200)
  @Requires('export')
  @ApiOperation({ summary: 'Record counts and the expected file size of an export (to warn before a large one)' })
  estimate(@CurrentActor() actor: Actor, @Body() dto: CreateExportDto) {
    return this.exports.estimate(actor, dto);
  }

  @Post()
  @HttpCode(202)
  @Requires('export')
  @ApiOperation({ summary: 'Start an export in the background; poll GET /exports/{id} for its progress' })
  start(@CurrentActor() actor: Actor, @Body() dto: CreateExportDto) {
    return this.exports.start(actor, dto);
  }

  // Polled every second or two while an export runs, so it is not rate limited (it reads memory only).
  @SkipThrottle()
  @Get(':id')
  @Requires('export')
  @ApiOperation({ summary: 'Progress of one of your exports, and its files when it is ready' })
  get(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.exports.get(actor, id);
  }

  @Get(':id/files/:name')
  @Requires('export')
  @ApiOperation({ summary: 'Download a file of one of your finished exports' })
  download(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string, @Param('name') name: string) {
    const file = this.exports.file(actor, id, name);
    return new StreamableFile(createReadStream(file.path), {
      type: file.type,
      length: file.bytes,
      disposition: `attachment; filename="${file.name}"`,
    });
  }

  @Delete(':id')
  @Requires('export')
  @ApiOperation({ summary: 'Cancel a running export, or delete a finished one and its files' })
  cancel(@CurrentActor() actor: Actor, @Param('id', ParseUUIDPipe) id: string) {
    return this.exports.cancel(actor, id);
  }
}
