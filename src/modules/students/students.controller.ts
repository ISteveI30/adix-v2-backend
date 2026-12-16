import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { StudentsService } from './students.service';

import {
  CreateStudentDto,
  QueryStudentsDto,
  StudentDto,
  UpdateStudentGuardiansDto,
  UpdateStudentStatusDto,
} from './dto/student.dto';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('students')
export class StudentsController {
  constructor(private readonly studentsService: StudentsService) {}

  @Get()
  findAll(@Query() dto: QueryStudentsDto) {
    return this.studentsService.findAll(dto);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.studentsService.findOne(id);
  }

  @Post()
  create(@Body() dto: CreateStudentDto, @CurrentUser() user: User) {
    return this.studentsService.create(dto, user.userId);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: StudentDto,
    @CurrentUser() user: User,
  ) {
    return this.studentsService.update(id, dto, user.userId);
  }

  @Patch(':id/status')
  updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateStudentStatusDto,
    @CurrentUser() user: User,
  ) {
    return this.studentsService.updateStatus(id, dto.isActive, user.userId);
  }

  @Get(':id/guardians')
  findGuardians(@Param('id', ParseIntPipe) id: number) {
    return this.studentsService.findGuardians(id);
  }

  @Patch(':id/guardians')
  updateGuardians(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateStudentGuardiansDto,
    @CurrentUser() user: User,
  ) {
    return this.studentsService.updateGuardians(id, dto.guardians, user.userId);
  }
}
