import { Type } from 'class-transformer';

import { IsEnum, IsInt, IsOptional, IsString, Matches, Min } from 'class-validator';

import { PaginationDto } from '../../../common/dto/pagination.dto';

export enum AttendanceFilter {
  ALL = 'ALL',
  PRESENT = 'PRESENT',
  LATE = 'LATE',
  ABSENT = 'ABSENT',
}

export class QueryAttendanceDto extends PaginationDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  academicPeriodId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cycleId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cycleGroupId?: number;

  @IsOptional()
  @IsEnum(AttendanceFilter)
  status: AttendanceFilter = AttendanceFilter.ALL;
}
