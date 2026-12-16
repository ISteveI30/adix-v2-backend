import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';
import { AcademicReportDto } from './academic-report.dto';

export class PerformanceReportDto extends AcademicReportDto {
  @IsOptional()
  @IsIn(['DAILY', 'WEEKLY', 'MOCK'])
  examType?: 'DAILY' | 'WEEKLY' | 'MOCK';

  @IsOptional()
  @IsIn(['INTERNAL', 'EXTERNAL'])
  participantType?: 'INTERNAL' | 'EXTERNAL';

  @IsOptional()
  @IsIn(['FINAL', 'ALL'])
  resultScope: 'FINAL' | 'ALL' = 'FINAL';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100)
  threshold = 50;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  minGrades = 2;
}

export class PerformanceRiskDto extends PerformanceReportDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}
