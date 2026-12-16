import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { PaginationDto } from '../../common/dto/pagination.dto';

import {
  CreateEnrollmentDto,
  EnrollmentAcademicDto,
  QueryEnrollmentsDto,
} from './dto/enrollment.dto';

import { EnrollmentsService } from './enrollments.service';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('enrollments')
export class EnrollmentsController {
  constructor(private readonly enrollmentsService: EnrollmentsService) {}

  @Get()
  findAll(@Query() dto: QueryEnrollmentsDto) {
    return this.enrollmentsService.findAll(dto);
  }

  @Get('student/:studentId/history')
  findStudentHistory(
    @Param('studentId', ParseIntPipe)
    studentId: number,

    @Query() dto: PaginationDto,
  ) {
    return this.enrollmentsService.findStudentHistory(studentId, dto);
  }

  @Get(':id/history')
  findHistory(@Param('id', ParseIntPipe) id: number, @Query() dto: PaginationDto) {
    return this.enrollmentsService.findHistory(id, dto);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.enrollmentsService.findOne(id);
  }

  @Post()
  create(@Body() dto: CreateEnrollmentDto, @CurrentUser() user: User) {
    return this.enrollmentsService.create(dto, user.userId);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: EnrollmentAcademicDto,
    @CurrentUser() user: User,
  ) {
    return this.enrollmentsService.update(id, dto, user.userId);
  }
}
