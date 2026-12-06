import { Type } from 'class-transformer';
import { IsIn, IsInt, IsNumber, IsObject, IsOptional, Max, Min } from 'class-validator';

/** Settings → Repair cost estimate. Ranges are checked again by EstimateService.saveConfig (with field names). */
export class EstimateConfigDto {
  @IsOptional() @IsIn(['USD', 'SYP', 'EUR', 'TRY']) currency?: string;
  @IsOptional() @Type(() => Number) @IsNumber() unitCostPerSqm?: number;
  /** BuildingUse → factor. */
  @IsOptional() @IsObject() usageFactors?: Record<string, number>;
  @IsOptional() @Type(() => Number) @IsNumber() heritageFactor?: number;
  @IsOptional() @Type(() => Number) @IsNumber() normalFactor?: number;
}

/** Preview with the values on the phone now (not saved): the review step before the final values are synced. */
export class EstimatePreviewDto {
  @IsOptional() @IsInt() @Min(0) @Max(100) damagePercent?: number;
  @IsOptional() @IsInt() @Min(1) @Max(200) levels?: number;
}
