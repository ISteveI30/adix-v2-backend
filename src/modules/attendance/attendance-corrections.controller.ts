import { Body, Controller, Param, ParseIntPipe, Put } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { CorrectAttendanceDto } from './dto/attendance-correction.dto';

import { AttendanceCorrectionsService } from './attendance-corrections.service';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('attendance')
export class AttendanceCorrectionsController {
  constructor(private readonly service: AttendanceCorrectionsService) {}

  @Put(':id/correction')
  correct(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CorrectAttendanceDto,
    @CurrentUser() user: User,
  ) {
    return this.service.correct(id, dto, user.userId);
  }
}
