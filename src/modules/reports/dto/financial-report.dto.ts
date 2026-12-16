import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Matches, Min } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { AcademicReportDto } from './academic-report.dto';

export class FinancialReportDto extends AcademicReportDto {}

export class CashFlowReportDto {
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateFrom!: string;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateTo!: string;
}

export class OverdueReportDto extends PaginationDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  academicPeriodId?: number;
}
