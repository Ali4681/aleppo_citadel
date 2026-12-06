import { Transform } from 'class-transformer';
import { IsDateString, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class FieldBuildingsQueryDto {
  @Transform(({ value }) => Number(value)) @IsInt() @Min(1) page = 1;
  /** Large pages: the app caches every building of the engineer's neighbourhoods for offline use. */
  @Transform(({ value }) => Number(value)) @IsInt() @Min(1) @Max(1000) limit = 500;
  @IsOptional() @IsString() @MaxLength(180) district?: string;
  /** Only buildings changed after this time (incremental refresh). */
  @IsOptional() @IsDateString() updatedSince?: string;
}
