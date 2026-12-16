import { Type } from 'class-transformer';

import { IsInt, IsOptional, IsString, Matches, Min } from 'class-validator';

import { PaginationDto } from '../../../common/dto/pagination.dto';

export class QueryAttendanceReconciliationDto extends PaginationDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  academicPeriodId!: number;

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

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateFrom!: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateTo!: string;
}
