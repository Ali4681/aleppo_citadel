import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsDateString, IsEnum, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
import { AssetCondition, AssetStatus } from '../generated/prisma/enums.js';
import { ASSESSABLE_TYPES, type AssessableType } from '../access/catalog.js';
import { GeometryDto, PhotoDto } from '../assets/assets.dto.js';

/** The values an assessment may propose. Which of them apply depends on the record type (ASSESSMENT_FIELDS). */
export class AssessmentChangesDto {
  @IsOptional() @IsInt() @Min(0) @Max(100) damagePercent?: number;
  @IsOptional() @IsEnum(AssetCondition) condition?: AssetCondition;
  @IsOptional() @IsEnum(AssetStatus) status?: AssetStatus;
  @IsOptional() @IsString() @MaxLength(4000) damageNotes?: string;
  @IsOptional() @IsDateString() inspectionDate?: string;
  @IsOptional() @IsDateString() lastInspectedAt?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(6) @ValidateNested({ each: true }) @Type(() => PhotoDto) photos?: PhotoDto[];
  /** The location: a corrected footprint (buildings). */
  @IsOptional() @IsObject() @ValidateNested() @Type(() => GeometryDto) geometry?: GeometryDto;
}

export class CreateAssessmentDto {
  @IsIn(ASSESSABLE_TYPES) entityType!: AssessableType;
  @IsUUID() entityId!: string;
  @IsObject() @ValidateNested() @Type(() => AssessmentChangesDto) changes!: AssessmentChangesDto;
  /** Submit for review straight away instead of saving a draft. */
  @IsOptional() @IsBoolean() submit?: boolean;
}

export class UpdateAssessmentDto {
  @IsOptional() @IsObject() @ValidateNested() @Type(() => AssessmentChangesDto) changes?: AssessmentChangesDto;
  @IsOptional() @IsBoolean() submit?: boolean;
}

export class RejectAssessmentDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString() @MinLength(3, { message: 'Give a reason for the rejection (at least 3 characters).' }) @MaxLength(2000) reason!: string;
}

export const ASSESSMENT_STATUSES = ['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED'] as const;
export class AssessmentQueryDto {
  @Transform(({ value }) => Number(value)) @IsInt() @Min(1) page = 1;
  @Transform(({ value }) => Number(value)) @IsInt() @Min(1) @Max(100) limit = 25;
  @IsOptional() @IsIn(ASSESSMENT_STATUSES) status?: (typeof ASSESSMENT_STATUSES)[number];
  /** Only my own assessments (always the case without assessments.approve). */
  @Transform(({ value }) => value === true || value === 'true') @IsBoolean() mine = false;
  @IsOptional() @IsIn(ASSESSABLE_TYPES) entityType?: AssessableType;
  @IsOptional() @IsUUID() entityId?: string;
}
