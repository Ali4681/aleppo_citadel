import { Controller, Get, Header, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentActor, Requires, type Actor } from '../access/access.js';
import { NetworksService } from './networks.service.js';

@ApiTags('Networks')
@ApiBearerAuth()
@Controller('networks')
export class NetworksController {
  constructor(private readonly networks: NetworksService) {}

  @Get('geojson')
  @Requires('networks.view')
  @Header('Content-Type', 'application/geo+json; charset=utf-8')
  @ApiOperation({ summary: 'Network nodes and segments in a bounding box, by utility type, limited to your neighbourhoods' })
  @ApiQuery({ name: 'bbox', required: true, description: 'minLongitude,minLatitude,maxLongitude,maxLatitude (at most 1° × 1°)' })
  @ApiQuery({ name: 'types', required: false, description: 'Comma-separated: WATER, WASTEWATER, STORMWATER, ELECTRICITY, TELECOMMUNICATIONS' })
  geojson(@CurrentActor() actor: Actor, @Query('bbox') bbox: string, @Query('types') types?: string) {
    return this.networks.geojson(actor, { bbox: String(bbox ?? ''), types: this.networks.parseTypes(types) });
  }

  @Get('export.geojson')
  @Requires('networks.view', 'export')
  @Header('Content-Type', 'application/geo+json; charset=utf-8')
  @Header('Content-Disposition', 'attachment; filename="aleppo-utility-networks.geojson"')
  @ApiOperation({ summary: 'Download the utility networks (from the database) as GeoJSON' })
  export(@CurrentActor() actor: Actor, @Query('types') types?: string) {
    return this.networks.geojson(actor, { types: this.networks.parseTypes(types), limit: 200_000 });
  }
}
