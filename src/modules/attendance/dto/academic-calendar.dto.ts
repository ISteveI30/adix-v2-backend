import { Transform, Type } from 'class-transformer';

import {
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

import { AcademicCalendarEventType } from '../../../generated/prisma/client';

import { PaginationDto } from '../../../common/dto/pagination.dto';

export class SaveCalendarEventDto {
  @IsInt()
  @Min(1)
  academicPeriodId!: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  cycleId?: number | null;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  eventDate!: string;

  @IsEnum(AcademicCalendarEventType)
  eventType!: AcademicCalendarEventType;

  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(3)
  @MaxLength(150)
  title!: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(1000)
  description?: string | null;

  @IsBoolean()
  requiresAttendance!: boolean;
}

export class CalendarEventStatusDto {
  @IsBoolean()
  isActive!: boolean;
}

export class QueryCalendarEventsDto extends PaginationDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  academicPeriodId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  cycleId?: number;

  @IsOptional()
  @IsEnum(AcademicCalendarEventType)
  eventType?: AcademicCalendarEventType;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateFrom?: string;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  dateTo?: string;

  @IsOptional()
  @IsEnum(['ALL', 'ACTIVE', 'ARCHIVED'])
  status?: 'ALL' | 'ACTIVE' | 'ARCHIVED';
}
