import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { LAYERS, type Layer } from './export-data.js';

export const EXPORT_KINDS = ['model', 'osm'] as const;
export const EXPORT_FORMATS = ['glb', 'gltf', 'obj', 'osm'] as const;
export const EXPORT_AREAS = ['all', 'bbox', 'district'] as const;
export const RESOLUTIONS = [1, 2, 5] as const;
/** OSM files hold records only: no ground, green areas or landmark models. */
export const OSM_LAYERS: readonly Layer[] = ['buildings', 'roads', 'networks', 'towers'];

/** A 3D model or OpenStreetMap export (POST /exports and POST /exports/estimate). */
export class CreateExportDto {
  @IsIn(EXPORT_KINDS) kind!: (typeof EXPORT_KINDS)[number];
  /** glb, gltf or obj for a model; osm for an OpenStreetMap file. */
  @IsIn(EXPORT_FORMATS) format!: (typeof EXPORT_FORMATS)[number];
  /** all: everything you may see; bbox: the map's current view; district: one of your neighbourhoods. */
  @IsIn(EXPORT_AREAS) area!: (typeof EXPORT_AREAS)[number];
  /** minLongitude,minLatitude,maxLongitude,maxLatitude (WGS84), for area = bbox. */
  @IsOptional() @IsString() @Matches(/^-?\d+(\.\d+)?(,-?\d+(\.\d+)?){3}$/) bbox?: string;
  /** Neighbourhood name, for area = district. */
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) district?: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(LAYERS.length) @IsIn(LAYERS, { each: true }) layers!: Layer[];
  /** Voxel size of the model in metres (1, 2 or 5; default 2). */
  @IsOptional() @Transform(({ value }) => Number(value)) @IsIn(RESOLUTIONS) resolution?: (typeof RESOLUTIONS)[number];
  /** Paint assessed buildings with the damage colours (default true). */
  @IsOptional() @IsBoolean() damageColors?: boolean;
  /** Use submitted, not yet approved, assessment values (assessments.approve only; ignored otherwise). */
  @IsOptional() @IsBoolean() includePending?: boolean;
}
