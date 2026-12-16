import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Min,
  ValidateNested,
} from 'class-validator';
import { ExamParticipantStatus, ExamParticipantType } from '../../../generated/prisma/client';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { StudentDto } from '../../students/dto/student.dto';

const money = /^\d{1,10}(\.\d{1,2})?$/;

export class QueryExamParticipantsDto extends PaginationDto {
  @IsOptional()
  @IsEnum(ExamParticipantStatus)
  status?: ExamParticipantStatus;

  @IsOptional()
  @IsEnum(ExamParticipantType)
  participantType?: ExamParticipantType;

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
}

export class AddInternalParticipantsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  enrollmentIds!: number[];
}

export class AddExternalParticipantDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  studentId?: number;

  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => StudentDto)
  student?: StudentDto;

  @IsOptional()
  @IsInt()
  @Min(1)
  areaId?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  careerId?: number | null;

  @IsOptional()
  @IsString()
  @Matches(money)
  baseFee?: string;

  @IsOptional()
  @IsString()
  @Matches(money)
  discountAmount?: string;

  @IsOptional()
  @IsBoolean()
  confirmed?: boolean;
}

export class ParticipantSelectionDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  participantIds!: number[];

  @IsOptional()
  @IsBoolean()
  confirmed?: boolean;
}

export class ChangeParticipantDiscountDto {
  @IsString()
  @Matches(money)
  discountAmount!: string;

  @IsOptional()
  @IsBoolean()
  confirmed?: boolean;
}
