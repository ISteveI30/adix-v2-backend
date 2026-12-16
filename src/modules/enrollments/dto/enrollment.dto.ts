import { Type } from 'class-transformer';

import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { AcademicModality, EnrollmentStatus } from '../../../generated/prisma/client';

import { PaginationDto } from '../../../common/dto/pagination.dto';

const moneyPattern = /^\d{1,10}(\.\d{1,2})?$/;
const datePattern = /^\d{4}-\d{2}-\d{2}$/;

export class QueryEnrollmentsDto extends PaginationDto {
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

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  studentId?: number;

  @IsOptional()
  @IsEnum(EnrollmentStatus)
  status?: EnrollmentStatus;
}

export class EnrollmentAcademicDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  cycleGroupId?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  areaId?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  careerId?: number | null;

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
  @MaxLength(30)
  targetAdmission?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  observations?: string | null;
}

export class EnrollmentInstallmentDto {
  @IsString()
  @Matches(moneyPattern)
  amount!: string;

  @IsString()
  @Matches(datePattern)
  dueDate!: string;
}

export class CreateEnrollmentDto extends EnrollmentAcademicDto {
  @IsInt()
  @Min(1)
  studentId!: number;

  @IsInt()
  @Min(1)
  cycleId!: number;

  @IsString()
  @Matches(datePattern)
  startDate!: string;

  @IsString()
  @Matches(datePattern)
  endDate!: string;

  @IsString()
  @Matches(moneyPattern)
  tuitionAmount!: string;

  @IsString()
  @Matches(moneyPattern)
  discountAmount!: string;

  @IsString()
  @Matches(moneyPattern)
  cardAmount!: string;

  @IsOptional()
  @IsString()
  @Matches(datePattern)
  cardDueDate?: string | null;

  @IsArray()
  @ArrayMaxSize(60)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => EnrollmentInstallmentDto)
  installments!: EnrollmentInstallmentDto[];
}
