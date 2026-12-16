import { Transform, Type } from 'class-transformer';

import {
  ArrayMaxSize,
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  IsEmail,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { InterestedStatus } from '../../../generated/prisma/client';

import { PaginationDto } from '../../../common/dto/pagination.dto';

import { CreateStudentDto } from '../../students/dto/student.dto';

export enum InterestedStatusAction {
  ARCHIVE = 'ARCHIVE',
  RESTORE = 'RESTORE',
}

export class QueryInterestedDto extends PaginationDto {
  @IsOptional()
  @IsEnum(InterestedStatus)
  status?: InterestedStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  academicPeriodId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cycleTypeId?: number;
}

export class InterestedDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  firstNames!: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  lastNames?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^\d{8}$/, {
    message: 'El DNI debe contener 8 dígitos.',
  })
  dni?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string | null;

  @IsOptional()
  @IsEmail()
  @MaxLength(150)
  email?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  academicPeriodId?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  cycleTypeId?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  observations?: string | null;
}

export class UpdateInterestedStatusDto {
  @IsEnum(InterestedStatusAction)
  action!: InterestedStatusAction;
}

export class BulkInterestedStatusDto extends UpdateInterestedStatusDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @ArrayMaxSize(100)
  @IsInt({ each: true })
  @Min(1, { each: true })
  ids!: number[];
}

export class ConvertInterestedDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  studentId?: number;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => CreateStudentDto)
  student?: CreateStudentDto;
}
