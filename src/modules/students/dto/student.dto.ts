import { Transform, Type } from 'class-transformer';

import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { GuardianRelationship } from '../../../generated/prisma/client';

import { PaginationDto } from '../../../common/dto/pagination.dto';
import { GuardianDto } from '../../guardians/dto/guardian.dto';

export class QueryStudentsDto extends PaginationDto {
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  @IsBoolean()
  includeExternal?: boolean;
}

export class StudentDto {
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  firstNames!: string;

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  lastNames!: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{8}$/, {
    message: 'El DNI debe contener 8 dígitos.',
  })
  dni?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  birthDate?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string | null;

  @IsOptional()
  @IsEmail()
  @MaxLength(150)
  email?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(250)
  address?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  school?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  observations?: string | null;
}

export class StudentGuardianDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  guardianId?: number;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => GuardianDto)
  guardian?: GuardianDto;

  @IsEnum(GuardianRelationship)
  relationship!: GuardianRelationship;

  @ValidateIf((_, value) => value !== undefined)
  @IsBoolean()
  isPrimary?: boolean;
}

export class CreateStudentDto extends StudentDto {
  @ValidateIf((_, value) => value !== undefined)
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => StudentGuardianDto)
  guardians?: StudentGuardianDto[];
}

export class UpdateStudentGuardiansDto {
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => StudentGuardianDto)
  guardians!: StudentGuardianDto[];
}

export class UpdateStudentStatusDto {
  @IsBoolean()
  isActive!: boolean;
}
