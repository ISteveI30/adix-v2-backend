import { Transform } from 'class-transformer';

import { IsEnum, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export enum EnrollmentStatusOperation {
  FINISH = 'FINISH',
  WITHDRAW = 'WITHDRAW',
  CANCEL = 'CANCEL',
  REACTIVATE = 'REACTIVATE',
}

export enum EnrollmentDebtPolicy {
  KEEP = 'KEEP',
  WAIVE = 'WAIVE',
}

export class UpdateEnrollmentStatusDto {
  @IsEnum(EnrollmentStatusOperation)
  action!: EnrollmentStatusOperation;

  @IsOptional()
  @IsEnum(EnrollmentDebtPolicy)
  debtPolicy?: EnrollmentDebtPolicy;

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  reason!: string;
}
