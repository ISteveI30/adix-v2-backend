import { Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { AttendanceAbsencesService } from './attendance-absences.service';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('attendance/absences')
export class AttendanceAbsencesController {
  constructor(private readonly attendanceAbsencesService: AttendanceAbsencesService) {}

  @Post('reconcile')
  @HttpCode(HttpStatus.OK)
  reconcile(@CurrentUser() user: User) {
    return this.attendanceAbsencesService.reconcileToday(user.userId);
  }
}
