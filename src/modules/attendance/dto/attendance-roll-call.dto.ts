import { Transform, Type } from 'class-transformer';

import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { AttendanceStatus } from '../../../generated/prisma/client';

export class QueryRollCallDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cycleGroupId!: number;
}

export class RollCallItemDto {
  @IsInt()
  @Min(1)
  enrollmentId!: number;

  @IsEnum(AttendanceStatus)
  status!: AttendanceStatus;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(1000)
  observations?: string;
}

export class SaveRollCallDto {
  @IsInt()
  @Min(1)
  cycleGroupId!: number;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  date!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => RollCallItemDto)
  items!: RollCallItemDto[];
}
