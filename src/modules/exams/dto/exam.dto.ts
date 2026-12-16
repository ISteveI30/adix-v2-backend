import { Type, Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { ExamStatus, ExamType } from '../../../generated/prisma/client';
import { PaginationDto } from '../../../common/dto/pagination.dto';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class ExamCycleInputDto {
  @IsInt()
  @Min(1)
  cycleId!: number;

  @IsBoolean()
  allGroups!: boolean;

  @IsArray()
  @ArrayMaxSize(500)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  groupIds!: number[];
}

export class SaveExamDto {
  @IsInt()
  @Min(1)
  academicPeriodId!: number;

  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(150)
  title!: string;

  @IsEnum(ExamType)
  examType!: ExamType;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  examDate!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  subjectId?: number | null;

  @IsInt()
  @Min(1)
  @Max(2147483647)
  totalQuestions!: number;

  @IsString()
  @Matches(/^\d{1,6}(\.\d{1,4})?$/)
  pointsPerCorrect!: string;

  @IsString()
  @Matches(/^\d{1,6}(\.\d{1,4})?$/)
  pointsPerIncorrect!: string;

  @IsString()
  @Matches(/^\d{1,6}(\.\d{1,4})?$/)
  pointsPerBlank!: string;

  @IsBoolean()
  allowsExternal!: boolean;

  @IsOptional()
  @IsBoolean()
  simulateAdmission?: boolean;

  @IsString()
  @Matches(/^\d{1,10}(\.\d{1,2})?$/)
  defaultFee!: string;

  @IsString()
  @Matches(/^\d{1,10}(\.\d{1,2})?$/)
  externalFee!: string;

  @IsOptional()
  @Transform(trim)
  @IsString()
  @MaxLength(1000)
  observations?: string | null;

  @IsArray()
  @ArrayMaxSize(100)
  @ArrayUnique((item: ExamCycleInputDto) => item?.cycleId)
  @ValidateNested({ each: true })
  @Type(() => ExamCycleInputDto)
  cycles!: ExamCycleInputDto[];
}

export class QueryExamsDto extends PaginationDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  academicPeriodId?: number;

  @IsOptional()
  @IsEnum(ExamType)
  examType?: ExamType;

  @IsOptional()
  @IsEnum(ExamStatus)
  status?: ExamStatus;
}

export class ChangeExamStatusDto {
  @IsEnum(ExamStatus)
  status!: ExamStatus;

  @IsOptional()
  @IsBoolean()
  confirmed?: boolean;
}
