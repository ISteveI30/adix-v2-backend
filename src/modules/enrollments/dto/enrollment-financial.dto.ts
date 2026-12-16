import { Transform, Type } from 'class-transformer';

import {
  ArrayMaxSize,
  IsArray,
  IsNotEmpty,
  IsObject,
  IsString,
  Matches,
  MaxLength,
  ValidateNested,
} from 'class-validator';

import { CreateEnrollmentDto, EnrollmentInstallmentDto } from './enrollment.dto';

const moneyPattern = /^\d{1,10}(\.\d{1,2})?$/;

export class TransferEnrollmentDto {
  @IsObject()
  @ValidateNested()
  @Type(() => CreateEnrollmentDto)
  enrollment!: CreateEnrollmentDto;

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}

export class RenegotiateEnrollmentDto {
  @IsString()
  @Matches(moneyPattern)
  tuitionAmount!: string;

  @IsString()
  @Matches(moneyPattern)
  discountAmount!: string;

  @IsArray()
  @ArrayMaxSize(60)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => EnrollmentInstallmentDto)
  installments!: EnrollmentInstallmentDto[];

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}
