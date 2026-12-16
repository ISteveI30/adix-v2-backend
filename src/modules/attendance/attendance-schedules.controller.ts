import { Body, Controller, Get, Param, ParseIntPipe, Put } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { AttendanceSchedulesService } from './attendance-schedules.service';

import { UpdateGroupSchedulesDto } from './dto/group-schedule.dto';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('attendance/groups')
export class AttendanceSchedulesController {
  constructor(private readonly schedulesService: AttendanceSchedulesService) {}

  @Get(':groupId/schedules')
  findAll(
    @Param('groupId', ParseIntPipe)
    groupId: number,
  ) {
    return this.schedulesService.findAll(groupId);
  }

  @Put(':groupId/schedules')
  update(
    @Param('groupId', ParseIntPipe)
    groupId: number,

    @Body()
    dto: UpdateGroupSchedulesDto,

    @CurrentUser()
    user: User,
  ) {
    return this.schedulesService.update(groupId, dto, user.userId);
  }
}
