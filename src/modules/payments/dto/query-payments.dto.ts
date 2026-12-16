import { Type } from 'class-transformer';

import { IsEnum, IsInt, IsOptional, IsString, Matches, Min } from 'class-validator';

import { PaginationDto } from '../../../common/dto/pagination.dto';

export enum PaymentHistoryStatus {
  ALL = 'ALL',
  REGISTERED = 'REGISTERED',
  REVERSED = 'REVERSED',
  PARTIALLY_REVERSED = 'PARTIALLY_REVERSED',
}

export class QueryPaymentsDto extends PaginationDto {
  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateFrom?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateTo?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  paymentMethodId?: number;

  @IsOptional()
  @IsEnum(PaymentHistoryStatus)
  status: PaymentHistoryStatus = PaymentHistoryStatus.ALL;
}
