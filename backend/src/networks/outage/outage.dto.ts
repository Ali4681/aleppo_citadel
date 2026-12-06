import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsUUID, Max, Min } from 'class-validator';
import { UtilityType } from '../../generated/prisma/enums.js';

const TYPES = Object.values(UtilityType);

export class OutageQueryDto {
  @IsIn(TYPES) type!: UtilityType;
}

/** What-if: parts to break on top of the current damage (or alone, with includeCurrent false). Nothing is saved. */
export class WhatIfDto {
  @IsIn(TYPES) type!: UtilityType;
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) segmentIds?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) nodeIds?: string[];
  @IsOptional() @IsBoolean() includeCurrent?: boolean;
}

export class CriticalQueryDto {
  @IsIn(TYPES) type!: UtilityType;
  @IsOptional() @Transform(({ value }) => Number(value)) @IsInt() @Min(1) @Max(500) limit = 20;
}

export class SourceMarkDto {
  @IsBoolean() source!: boolean;
}
