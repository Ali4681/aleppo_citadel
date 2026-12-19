import { Controller, Get, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentActor, Requires, type Actor } from '../access/access.js';
import { FieldBuildingsQueryDto } from './field.dto.js';
import { FieldService } from './field.service.js';

/** The field app (field engineers): their neighbourhoods and the buildings in them. */
@ApiTags('Field app')
@ApiBearerAuth()
@Controller('field')
export class FieldController {
  constructor(private readonly field: FieldService) {}

  @Get('areas')
  @Requires('assessments.submit')
  @ApiOperation({ summary: 'Your assigned neighbourhoods with their building counts' })
  areas(@CurrentActor() actor: Actor) {
    return this.field.areas(actor);
  }

  @Get('buildings')
  @Requires('assessments.submit', 'buildings.view')
  @ApiOperation({ summary: 'Buildings in your neighbourhoods, compact (centre point, damage, latest assessment status), for offline caching' })
  buildings(@Query() query: FieldBuildingsQueryDto, @CurrentActor() actor: Actor) {
    return this.field.buildings(query, actor);
  }

  @Get('buildings/:id')
  @Requires('assessments.submit', 'buildings.view')
  @ApiOperation({ summary: 'One building in your neighbourhoods with its assessment history' })
  building(@Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor) {
    return this.field.building(id, actor);
  }
}
