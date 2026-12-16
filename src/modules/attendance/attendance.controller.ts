import { Body, Controller, Get, Post, Query } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { RegisterAttendanceDto } from './dto/register-attendance.dto';

import { QueryAttendanceDto } from './dto/query-attendance.dto';

import { AttendanceService } from './attendance.service';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('attendance')
export class AttendanceController {
  constructor(private readonly attendanceService: AttendanceService) {}

  @Get()
  findAll(@Query() dto: QueryAttendanceDto) {
    return this.attendanceService.findAll(dto);
  }

  @Post('register')
  register(
    @Body() dto: RegisterAttendanceDto,

    @CurrentUser() user: User,
  ) {
    return this.attendanceService.register(dto, user.userId);
  }
}
