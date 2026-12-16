import { Type } from 'class-transformer';
import { IsInt, Min } from 'class-validator';

export class AcademicReportDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  academicPeriodId!: number;
}
