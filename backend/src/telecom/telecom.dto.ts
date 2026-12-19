import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PartialType } from '@nestjs/swagger';
import { OperatorStatus, TowerStatus } from '../generated/prisma/enums.js';
import { TECHNOLOGIES, type Technology } from './coverage.math.js';
import { TECHNOLOGY_CHOICES, type OperatorChoice, type TechnologyChoice } from './coverage.engine.js';
import { OPERATOR_COLORS } from './operator-colors.js';

/** An operator id (UUID) or ALL (the strongest operator). */
const OPERATOR_CHOICE = /^(ALL|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
const STATUSES = Object.values(TowerStatus);
const list = ({ value }: { value: unknown }) =>
  typeof value === 'string'
    ? value
        .split(',')
        .map((item) => item.trim())
        .filter(Boolean)
    : value;

export class TowerTechnologyDto {
  @IsIn(TECHNOLOGIES) technology!: Technology;
  /** Sector EIRP at boresight (dBm). */
  @Type(() => Number) @IsNumber() @Min(20) @Max(90) eirpDbm!: number;
  @Type(() => Number) @IsNumber() @Min(400) @Max(6000) bandMhz!: number;
}

export class TowerSectorDto {
  @Type(() => Number) @IsNumber() @Min(0) @Max(360) azimuthDeg!: number;
  @Type(() => Number) @IsNumber() @Min(10) @Max(360) beamwidthDeg!: number;
}

export class CreateTowerDto {
  @IsString() @MaxLength(160) name!: string;
  @IsOptional() @IsString() @MaxLength(160) nameAr?: string;
  /** The operator's id (telecom_operators); it must be ACTIVE when a tower is added or moved to it. */
  @IsUUID('all') operatorId!: string;
  @Type(() => Number) @IsNumber() @Min(-180) @Max(180) longitude!: number;
  @Type(() => Number) @IsNumber() @Min(-90) @Max(90) latitude!: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(-50) @Max(500) groundElevationM?: number | null;
  @Type(() => Number) @IsNumber() @Min(3) @Max(150) antennaHeightM!: number;
  /** One entry per technology (2G, 3G, 4G, 5G), each with its EIRP and band. */
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(4) @ValidateNested({ each: true }) @Type(() => TowerTechnologyDto) technologies!: TowerTechnologyDto[];
  /** 1–3 sectors; an empty list is an omnidirectional antenna. */
  @IsArray() @ArrayMaxSize(3) @ValidateNested({ each: true }) @Type(() => TowerSectorDto) sectors!: TowerSectorDto[];
  @IsOptional() @IsIn(STATUSES) status?: TowerStatus;
  @IsOptional() @IsString() @MaxLength(120) district?: string | null;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string | null;
}

export class UpdateTowerDto extends PartialType(CreateTowerDto) {}

export class TowerQueryDto {
  /** Operator ids (omit for every operator). */
  @IsOptional() @Transform(list) @IsArray() @IsUUID('all', { each: true }) operator?: string[];
  /** Towers carrying any of these technologies. */
  @IsOptional() @Transform(list) @IsArray() @IsIn(TECHNOLOGIES, { each: true }) technology?: Technology[];
  @IsOptional() @Transform(list) @IsArray() @IsIn(STATUSES, { each: true }) status?: TowerStatus[];
  @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean() includeDeleted?: boolean;
}

export class CoverageQueryDto {
  /** Which operators' rasters to send (operator ids; default every operator with coverage). */
  @IsOptional() @Transform(list) @IsArray() @IsUUID('all', { each: true }) operator?: string[];
}

/** Switch towers off (temporarily, nothing is saved) and see the coverage they leave behind. */
export class CoverageWhatIfDto {
  @IsArray() @ArrayMaxSize(100) @IsUUID('all', { each: true }) towerIds!: string[];
  /** The view the map shows: the buildings that drop a level are listed for this operator id (or ALL) and technology (default ALL, best). */
  @IsOptional() @IsString() @Matches(OPERATOR_CHOICE) operator?: OperatorChoice;
  @IsOptional() @IsIn(TECHNOLOGY_CHOICES) technology?: TechnologyChoice;
}

export class CoverageBuildingQueryDto {
  /** The building's external ID, e.g. way/123456. */
  @IsString() @MaxLength(120) externalId!: string;
}

export class CoverageCountsQueryDto {
  @IsOptional() @IsString() @Matches(OPERATOR_CHOICE) operator?: OperatorChoice;
  @IsOptional() @IsIn(TECHNOLOGY_CHOICES) technology?: TechnologyChoice;
}

/** Settings → Telecom coverage. Values are clamped to safe ranges by normaliseSettings. */
export class CoverageSettingsDto {
  @IsOptional() @Type(() => Number) @IsNumber() @Min(10) @Max(50) gridSizeM?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(10) receiverHeightM?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(500) @Max(20000) maxRangeM?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(3) hataCityCorrectionDb?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(20) obstructionPerBuildingDb?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(60) obstructionMaxDb?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(10) @Max(40) sectorFrontToBackDb?: number;
  /** Per technology: { thresholds: { excellent, good, weak }, referenceOffsetDb }. */
  @IsOptional() @IsObject() technologies?: Record<string, unknown>;
}

/** Settings of a telecom operator (Telecom operators page). The logo is uploaded separately (multipart). */
export class CreateOperatorDto {
  @IsString() @MinLength(1) @MaxLength(80) nameEn!: string;
  @IsString() @MinLength(1) @MaxLength(80) nameAr!: string;
  /** Short code shown on chips: 2–8 Latin letters or digits (stored in capitals). */
  @IsString() @Matches(/^[A-Za-z0-9]{2,8}$/) code!: string;
  /** One of the allowed token colours (never red or violet). */
  @IsIn(OPERATOR_COLORS) color!: string;
  @IsOptional() @IsIn(Object.values(OperatorStatus)) status?: OperatorStatus;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(9999) sortOrder?: number;
  @IsOptional() @IsString() @MaxLength(4000) notes?: string | null;
}
export class UpdateOperatorDto extends PartialType(CreateOperatorDto) {}

export class OperatorQueryDto {
  /** Include deleted operators (needs records.delete). */
  @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean() includeDeleted?: boolean;
}

/** Move every tower of one operator to another (before deleting it). */
export class ReassignOperatorDto {
  @IsUUID('all') toOperatorId!: string;
}
