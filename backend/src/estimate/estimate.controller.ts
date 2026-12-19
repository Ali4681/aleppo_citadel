import { Body, Controller, Get, Ip, Param, ParseUUIDPipe, Patch, Req } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentActor, RequiresAny, type Actor } from '../access/access.js';
import { EstimateConfigDto } from './estimate.dto.js';
import { EstimateService } from './estimate.service.js';

/**
 * Repair-cost estimate settings and a building's latest estimate. The estimate is advice for the cost estimator; the
 * official repair cost is only ever set through the building record.
 */
@ApiTags('Cost estimate')
@ApiBearerAuth()
@Controller('cost-estimates')
export class EstimateController {
  constructor(private readonly estimates: EstimateService) {}

  @Get('config')
  @RequiresAny('settings.manage', 'costs.edit', 'assessments.submit', 'assessments.approve', 'buildings.edit')
  @ApiOperation({ summary: 'Unit cost per m², usage and heritage factors, currency (placeholder until saved)' })
  config() {
    return this.estimates.config();
  }

  @Patch('config')
  @RequiresAny('settings.manage', 'costs.edit')
  @ApiOperation({ summary: 'Change the estimate settings (validated, versioned, written to the change log)' })
  save(@Body() dto: EstimateConfigDto, @CurrentActor() actor: Actor, @Req() request: Request, @Ip() ip: string) {
    return this.estimates.saveConfig(dto, actor, { ipAddress: ip, userAgent: request.get('user-agent') });
  }

  @Get('buildings/:id')
  @RequiresAny('costs.edit', 'assessments.approve', 'buildings.edit')
  @ApiOperation({ summary: 'The latest submitted or approved estimate for a building, next to its official repair cost' })
  building(@Param('id', new ParseUUIDPipe()) id: string, @CurrentActor() actor: Actor) {
    return this.estimates.forBuilding(id, actor);
  }
}
