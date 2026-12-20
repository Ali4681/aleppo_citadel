import { Transform, Type } from 'class-transformer';
import {
  Allow,
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  AssetCondition,
  AssetStatus,
  BuildingMaterial,
  BuildingUse,
  ClosureReason,
  NetworkAssetKind,
  NetworkNodeKind,
  RoadClass,
  RoadDeadEnd,
  RoadSurface,
  UtilityType,
} from '../generated/prisma/enums.js';
import { PartialType } from '@nestjs/swagger';

export const QUICK_FILTER_VALUES = [
  'damaged',
  'severe',
  'destroyed',
  'unassessed',
  'heritage',
  'attention',
  'maintenance',
  'deadEnds',
  'closed',
  'active',
  'planned',
] as const;
export type QuickFilter = (typeof QUICK_FILTER_VALUES)[number];
export const SORT_KEYS = ['updatedAt', 'name', 'nameAr', 'damagePercent', 'repairCost', 'district', 'lengthMeters'] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export class PageQueryDto {
  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  page = 1;

  @Transform(({ value }) => Number(value))
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 25;

  @IsOptional()
  @IsString()
  @MaxLength(180)
  search?: string;

  @IsOptional()
  @IsEnum(AssetStatus)
  status?: AssetStatus;

  @IsOptional()
  @IsEnum(AssetCondition)
  condition?: AssetCondition;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  district?: string;

  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  includeDeleted = false;

  /** Quick-filter tab. Each list accepts only its own values (see QUICK_FILTERS in assets.service.ts). */
  @IsOptional()
  @IsIn(QUICK_FILTER_VALUES)
  quick?: QuickFilter;

  @IsOptional()
  @IsIn(SORT_KEYS)
  sort?: SortKey;

  @IsOptional()
  @IsIn(['asc', 'desc'])
  order?: 'asc' | 'desc';
}

export const AUDIT_ENTITY_TYPES = ['building', 'road', 'network', 'networkNode', 'networkSegment', 'user', 'role', 'neighborhood', 'settings'] as const;
export const AUDIT_ACTIONS = ['CREATE', 'UPDATE', 'DELETE', 'RESTORE', 'SUBMIT', 'APPROVE', 'REJECT'] as const;

/** Change log filters: who, which record type, which action, and a date range (inclusive, ISO dates). */
export class AuditQueryDto extends PageQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(254)
  actor?: string;

  @IsOptional()
  @IsIn(AUDIT_ENTITY_TYPES)
  entityType?: (typeof AUDIT_ENTITY_TYPES)[number];

  @IsOptional()
  @IsIn(AUDIT_ACTIONS)
  action?: (typeof AUDIT_ACTIONS)[number];

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export class GeometryDto {
  @IsString()
  type!: string;

  @Allow()
  coordinates!: unknown;
}

/** An assessment photo, sent inline as a data URL (JPEG, PNG or WebP, at most about 2 MB). */
export class PhotoDto {
  @IsString()
  @MaxLength(2_800_000)
  @Matches(/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/, { message: 'A photo must be a JPEG, PNG or WebP image.' })
  dataUrl!: string;
  @IsOptional() @IsString() @MaxLength(160) name?: string;
  @IsOptional() @IsDateString() addedAt?: string;
}

class BaseAssetDto {
  @IsOptional() @IsString() @MaxLength(180) externalId?: string;
  @IsOptional() @IsString() @MaxLength(120) source?: string;
  @IsOptional() @IsString() @MaxLength(240) name?: string;
  @IsOptional() @IsString() @MaxLength(240) nameAr?: string;
  @IsOptional() @IsEnum(AssetStatus) status?: AssetStatus;
  @IsOptional() @IsEnum(AssetCondition) condition?: AssetCondition;
  @IsOptional() @IsString() @MaxLength(120) address?: string;
  @IsOptional() @IsString() @MaxLength(120) district?: string;
  @IsObject() @ValidateNested() @Type(() => GeometryDto) geometry!: GeometryDto;
  @IsOptional() @IsObject() properties?: Record<string, unknown>;
}

export class CreateBuildingDto extends BaseAssetDto {
  @IsEnum(BuildingUse) use!: BuildingUse;
  @IsOptional() @IsEnum(BuildingMaterial) material?: BuildingMaterial;
  @IsOptional() @IsInt() @Min(0) @Max(300) levels?: number;
  @IsOptional() @IsNumber() @Min(0) heightMeters?: number;
  @IsOptional() @IsNumber() @Min(0) footprintAreaSqm?: number;
  @IsOptional() @IsInt() @Min(0) @Max(2100) constructionYear?: number;
  @IsOptional() @IsBoolean() heritageProtected?: boolean;
  @IsOptional() @IsString() @MaxLength(4000) heritageNotes?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(6) @ValidateNested({ each: true }) @Type(() => PhotoDto) photos?: PhotoDto[];
  @IsOptional() @IsString() @MaxLength(4000) damageNotes?: string;
  @IsOptional() @IsString() @Matches(/^#[0-9A-Fa-f]{6}$/) displayColor?: string;
  @IsOptional() @IsString() @MaxLength(4000) editorNote?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100) damagePercent?: number;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(999999999999) repairCost?: number;
  @IsOptional() @IsString() @Matches(/^(USD|SYP|EUR|TRY)$/) costCurrency?: string;
  @IsOptional() @IsDateString() inspectionDate?: string;
  @IsOptional() @IsDateString() nextInspectionDate?: string;
}

export class UpdateBuildingDto extends PartialType(CreateBuildingDto) {}

export class CreateRoadDto extends BaseAssetDto {
  @IsOptional() @IsEnum(RoadClass) roadClass?: RoadClass;
  @IsOptional() @IsEnum(RoadSurface) surface?: RoadSurface;
  @IsOptional() @IsInt() @Min(0) @Max(32) lanes?: number;
  @IsOptional() @IsNumber() @Min(0) widthMeters?: number;
  @IsOptional() @IsNumber() @Min(0) lengthMeters?: number;
  @IsOptional() @IsInt() @Min(0) @Max(250) speedLimitKph?: number;
  @IsOptional() @IsBoolean() oneWay?: boolean;
  @IsOptional() @IsBoolean() lit?: boolean;
  @IsOptional() @IsString() @MaxLength(120) addressFrom?: string;
  @IsOptional() @IsString() @MaxLength(120) addressTo?: string;
  @IsOptional() @IsDateString() lastInspectedAt?: string;
  /** Internal note (notes.view), like a building's. */
  @IsOptional() @IsString() @MaxLength(4000) editorNote?: string;
  /** Which end has no exit (START, END, BOTH or NONE); an end that touches another road is refused (DEAD_END_CONNECTED). */
  @IsOptional() @IsEnum(RoadDeadEnd) deadEnd?: RoadDeadEnd;
  @IsOptional() @IsString() @MaxLength(500) deadEndNote?: string;
}

export const CLOSURE_ACTIONS = ['close', 'update', 'reopen'] as const;
/**
 * A road closure change, proposed in a data edit (changes.closure) or saved directly with a road edit (closure): close the whole road or a part of it (distances along the
 * line from its start), change an active closure, or reopen one. Applied to the road's closures on approval, or at once on a direct edit.
 */
export class ClosureChangeDto {
  @IsIn(CLOSURE_ACTIONS) action!: (typeof CLOSURE_ACTIONS)[number];
  /** The active closure to change or reopen. */
  @IsOptional() @IsUUID() closureId?: string;
  @IsOptional() @IsBoolean() whole?: boolean;
  @IsOptional() @IsNumber() @Min(0) @Max(100_000) fromMeters?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100_000) toMeters?: number;
  @IsOptional() @IsEnum(ClosureReason) reason?: ClosureReason;
  @IsOptional() @IsString() @MaxLength(2000) note?: string;
  @IsOptional() @IsDateString() closedSince?: string;
  @IsOptional() @IsDateString() reopenExpected?: string;
}

export class UpdateRoadDto extends PartialType(CreateRoadDto) {
  /** A closure change saved with this edit (roads.edit), written to the change log with it. */
  @IsOptional() @IsObject() @ValidateNested() @Type(() => ClosureChangeDto) closure?: ClosureChangeDto;
}

export class CreateNetworkDto {
  @IsString() @MaxLength(160) name!: string;
  @IsOptional() @IsString() @MaxLength(160) nameAr?: string;
  @IsEnum(UtilityType) utilityType!: UtilityType;
  @IsOptional() @IsString() @MaxLength(180) operator?: string;
  @IsOptional() @IsString() @MaxLength(2000) description?: string;
  @IsOptional() @IsEnum(AssetStatus) status?: AssetStatus;
  @IsOptional() @IsString() @MaxLength(120) district?: string;
  @IsObject() @ValidateNested() @Type(() => GeometryDto) geometry!: GeometryDto;
}

export class UpdateNetworkDto extends PartialType(CreateNetworkDto) {}

export class CreateNetworkNodeDto {
  @IsUUID() networkId!: string;
  @IsOptional() @IsString() @MaxLength(180) externalId?: string;
  @IsOptional() @IsString() @MaxLength(240) name?: string;
  @IsEnum(NetworkNodeKind) nodeKind!: NetworkNodeKind;
  @IsOptional() @IsEnum(AssetStatus) status?: AssetStatus;
  @IsOptional() @IsEnum(AssetCondition) condition?: AssetCondition;
  @IsOptional() @IsString() @MaxLength(120) district?: string;
  @IsOptional() @IsNumber() elevationM?: number;
  @IsOptional() @IsDateString() installDate?: string;
  @IsOptional() @IsDateString() lastInspectedAt?: string;
  @IsObject() @ValidateNested() @Type(() => GeometryDto) geometry!: GeometryDto;
  @IsOptional() @IsObject() properties?: Record<string, unknown>;
}

export class UpdateNetworkNodeDto extends PartialType(CreateNetworkNodeDto) {}

export class CreateNetworkSegmentDto {
  @IsUUID() networkId!: string;
  @IsOptional() @IsString() @MaxLength(180) externalId?: string;
  @IsOptional() @IsString() @MaxLength(240) name?: string;
  @IsOptional() @IsEnum(NetworkAssetKind) assetKind?: NetworkAssetKind;
  @IsOptional() @IsEnum(AssetStatus) status?: AssetStatus;
  @IsOptional() @IsEnum(AssetCondition) condition?: AssetCondition;
  @IsOptional() @IsUUID() fromNodeId?: string;
  @IsOptional() @IsUUID() toNodeId?: string;
  @IsOptional() @IsString() @MaxLength(120) material?: string;
  @IsOptional() @IsNumber() @Min(0) diameterMm?: number;
  @IsOptional() @IsNumber() @Min(0) lengthMeters?: number;
  @IsOptional() @IsNumber() @Min(0) depthMeters?: number;
  @IsOptional() @IsNumber() slopePercent?: number;
  @IsOptional() @IsNumber() @Min(0) pressureBar?: number;
  @IsOptional() @IsNumber() @Min(0) capacity?: number;
  @IsOptional() @IsString() @MaxLength(40) capacityUnit?: string;
  @IsOptional() @IsNumber() @Min(0) voltageKv?: number;
  @IsOptional() @IsInt() @Min(1) @Max(8) phases?: number;
  @IsOptional() @IsInt() @Min(0) @Max(100000) fiberCount?: number;
  @IsOptional() @IsNumber() @Min(0) bandwidthMbps?: number;
  @IsOptional() @IsDateString() installDate?: string;
  @IsOptional() @IsDateString() lastInspectedAt?: string;
  @IsOptional() @IsString() @MaxLength(120) district?: string;
  @IsObject() @ValidateNested() @Type(() => GeometryDto) geometry!: GeometryDto;
  @IsOptional() @IsObject() properties?: Record<string, unknown>;
}

export class UpdateNetworkSegmentDto extends PartialType(CreateNetworkSegmentDto) {}

export class DashboardQueryDto {
  /** Count submitted (not yet approved) assessments too; only for roles with assessments.approve. */
  @Transform(({ value }) => value === true || value === 'true') @IsBoolean() includePending = false;
}

export class MapQueryDto extends DashboardQueryDto {
  @IsString() @MaxLength(200) bbox!: string;
}

export class WorklistQueryDto {
  @Transform(({ value }) => Number(value)) @IsInt() @Min(1) page = 1;
  @Transform(({ value }) => Number(value)) @IsInt() @Min(1) @Max(100) limit = 25;
  @IsOptional() @IsIn(['protected', 'missing']) filter?: 'protected' | 'missing';
}
