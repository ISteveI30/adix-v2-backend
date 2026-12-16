import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsEnum,
  IsInt,
  IsObject,
  IsOptional,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { ExamParticipantType } from '../../../generated/prisma/client';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export class QueryExamResultsDto extends PaginationDto {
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
  areaId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  careerId?: number;

  @IsOptional()
  @IsEnum(ExamParticipantType)
  participantType?: ExamParticipantType;
}

export class ExamVacancyDto {
  @IsInt()
  @Min(1)
  careerId!: number;

  @IsInt()
  @Min(1)
  @Max(2147483647)
  vacancies!: number;
}

export class SaveExamVacanciesDto {
  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique((item: ExamVacancyDto) => item?.careerId)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => ExamVacancyDto)
  vacancies!: ExamVacancyDto[];
}
