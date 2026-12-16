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
  Min,
  ValidateNested,
} from 'class-validator';

export enum GradeOperation {
  GRADE = 'GRADE',
  ABSENT = 'ABSENT',
  RESET = 'RESET',
}

export class ExamGradeItemDto {
  @IsInt()
  @Min(1)
  participantId!: number;

  @IsEnum(GradeOperation)
  operation!: GradeOperation;

  @IsOptional()
  @IsInt()
  @Min(0)
  correctAnswers?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  incorrectAnswers?: number;
}

export class SaveExamGradesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ArrayUnique((item: ExamGradeItemDto) => item?.participantId)
  @IsObject({ each: true })
  @ValidateNested({ each: true })
  @Type(() => ExamGradeItemDto)
  items!: ExamGradeItemDto[];

  @IsOptional()
  @IsBoolean()
  confirmed?: boolean;
}
