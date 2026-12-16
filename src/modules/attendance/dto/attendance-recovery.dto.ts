import { Transform, Type } from 'class-transformer';

import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

import { AttendanceRecoveryStatus } from '../../../generated/prisma/client';

import { PaginationDto } from '../../../common/dto/pagination.dto';

export class ScheduleRecoveryDto {
  @IsInt()
  @Min(1)
  attendanceId!: number;

  @IsInt()
  @Min(1)
  cycleId!: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  cycleGroupId?: number | null;

  @IsInt()
  @Min(1)
  shiftId!: number;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  recoveryDate!: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(1000)
  observations?: string | null;
}

export class CancelRecoveryDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(3)
  @MaxLength(1000)
  reason!: string;
}

export class QueryRecoveriesDto extends PaginationDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;

  @IsOptional()
  @IsEnum(AttendanceRecoveryStatus)
  status?: AttendanceRecoveryStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  studentId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cycleId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  shiftId?: number;
}
