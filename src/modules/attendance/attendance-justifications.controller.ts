import { Body, Controller, Delete, Param, ParseIntPipe, Put } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { AttendanceJustificationDto } from './dto/attendance-justification.dto';
import { AttendanceJustificationsService } from './attendance-justifications.service';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('attendance')
export class AttendanceJustificationsController {
  constructor(private readonly service: AttendanceJustificationsService) {}

  @Put(':id/justification')
  justify(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AttendanceJustificationDto,
    @CurrentUser() user: User,
  ) {
    return this.service.justify(id, dto, user.userId);
  }

  @Delete(':id/justification')
  remove(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: User) {
    return this.service.remove(id, user.userId);
  }
}
