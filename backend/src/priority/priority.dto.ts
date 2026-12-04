import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, ArrayUnique, IsArray, IsInt, IsNumber, IsObject, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';

const toInt = ({ value }: { value: unknown }) => (value === undefined || value === '' ? undefined : Number(value));

export class PriorityListQueryDto {
  @IsOptional() @Transform(toInt) @IsInt() @Min(1) @Max(200) limit = 20;
  @IsOptional() @Transform(toInt) @IsInt() @Min(0) offset = 0;
}

export class PriorityConfigDto {
  /** The ten upper-triangle comparisons (Saaty 1–9 or a reciprocal 1/2 … 1/9), in PAIRS order. */
  @IsArray() @ArrayMinSize(10) @ArrayMaxSize(10) @IsNumber({ allowNaN: false, allowInfinity: false }, { each: true }) comparisons!: number[];
  /** Usage importance per building use, 0..1. Uses left out keep their current value. */
  @IsOptional() @IsObject() usage?: Record<string, number>;
}

export class EvaluationSampleDto {
  @IsOptional() @Transform(toInt) @IsInt() @Min(11) @Max(100) size = 30;
}

export class CreateEvaluationDto {
  /** Every building shown to the expert. */
  @IsArray() @ArrayMinSize(11) @ArrayMaxSize(100) @ArrayUnique() @IsUUID('all', { each: true }) sampleIds!: string[];
  /** The expert's top 10, most urgent first. */
  @IsArray() @ArrayMinSize(10) @ArrayMaxSize(10) @ArrayUnique() @IsUUID('all', { each: true }) expertIds!: string[];
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}
