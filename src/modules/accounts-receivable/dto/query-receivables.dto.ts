import { Type } from 'class-transformer';

import { IsEnum, IsInt, IsOptional, Min } from 'class-validator';

import { PaginationDto } from '../../../common/dto/pagination.dto';

export enum ReceivableFilter {
  ALL = 'ALL',
  OVERDUE = 'OVERDUE',
  DUE_TODAY = 'DUE_TODAY',
  UPCOMING = 'UPCOMING',
}

export class QueryReceivablesDto extends PaginationDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  academicPeriodId?: number;

  @IsOptional()
  @IsEnum(ReceivableFilter)
  status: ReceivableFilter = ReceivableFilter.ALL;
}
