import { Transform } from 'class-transformer';
import { IsEnum, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export enum AttendanceEntryMethod {
  BARCODE = 'BARCODE',
  MANUAL = 'MANUAL',
}

export class RegisterAttendanceDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(20)
  studentCode!: string;

  @IsEnum(AttendanceEntryMethod)
  registrationMethod!: AttendanceEntryMethod;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(1000)
  observations?: string;
}
