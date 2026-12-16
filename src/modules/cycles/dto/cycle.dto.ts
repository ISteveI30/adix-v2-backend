import { Transform, Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

import { CycleStatus } from '../../../generated/prisma/client';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export class QueryCyclesDto extends PaginationDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  academicPeriodId!: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cycleTypeId?: number;

  @IsOptional()
  @IsEnum(CycleStatus)
  status?: CycleStatus;
}

export class CycleDto {
  @IsInt()
  @Min(1)
  cycleTypeId!: number;

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  name!: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate!: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  endDate!: string;

  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  @Max(7, { each: true })
  attendanceDays!: number[];

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  observations?: string | null;
}

export class CreateCycleDto extends CycleDto {
  @IsInt()
  @Min(1)
  academicPeriodId!: number;
}

export class UpdateCycleStatusDto {
  @IsEnum(CycleStatus)
  status!: CycleStatus;
}
