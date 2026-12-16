import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { QueryRollCallDto, SaveRollCallDto } from './dto/attendance-roll-call.dto';

import { AttendanceRollCallService } from './attendance-roll-call.service';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('attendance/roll-call')
export class AttendanceRollCallController {
  constructor(private readonly service: AttendanceRollCallService) {}

  @Get()
  findAll(@Query() dto: QueryRollCallDto) {
    return this.service.findAll(dto);
  }

  @Post()
  @HttpCode(HttpStatus.OK)
  save(@Body() dto: SaveRollCallDto, @CurrentUser() user: User) {
    return this.service.save(dto, user.userId);
  }
}
