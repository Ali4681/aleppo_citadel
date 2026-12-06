import { Transform, Type } from 'class-transformer';
import { IsInt, IsNumber, Max, Min } from 'class-validator';

export class GateThresholdDto {
  /** Summed probability of the building prompts a photo needs to be accepted (0.05–0.95). */
  @Type(() => Number) @IsNumber() threshold!: number;
}

export class GateRejectionQueryDto {
  @Transform(({ value }) => Number(value)) @IsInt() @Min(1) page = 1;
  @Transform(({ value }) => Number(value)) @IsInt() @Min(1) @Max(100) limit = 20;
}
