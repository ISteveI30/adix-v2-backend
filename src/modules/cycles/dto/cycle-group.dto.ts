import { Transform } from 'class-transformer';
import {
  IsBoolean,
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

import { AcademicModality } from '../../../generated/prisma/client';

export class CycleGroupDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  areaId?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  shiftId?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  classroomId?: number | null;

  @IsOptional()
  @IsEnum(AcademicModality)
  modality?: AcademicModality | null;

  @IsOptional()
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  earlyEntryTime?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  entryTime?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  exitTime?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1440)
  toleranceMinutes?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  observations?: string | null;
}

export class UpdateCycleGroupStatusDto {
  @IsBoolean()
  isActive!: boolean;
}
