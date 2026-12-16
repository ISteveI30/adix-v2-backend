import { Body, Controller, Param, ParseIntPipe, Patch } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { UpdateEnrollmentStatusDto } from './dto/enrollment-status.dto';

import { EnrollmentStatusService } from './enrollment-status.service';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('enrollments')
export class EnrollmentStatusController {
  constructor(private readonly enrollmentStatusService: EnrollmentStatusService) {}

  @Patch(':id/status')
  updateStatus(
    @Param('id', ParseIntPipe)
    id: number,

    @Body()
    dto: UpdateEnrollmentStatusDto,

    @CurrentUser()
    user: User,
  ) {
    return this.enrollmentStatusService.updateStatus(id, dto, user.userId);
  }
}
