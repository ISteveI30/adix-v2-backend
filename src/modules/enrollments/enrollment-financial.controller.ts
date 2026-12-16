import { Body, Controller, Param, ParseIntPipe, Post } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { EnrollmentFinancialService } from './enrollment-financial.service';

import { TransferEnrollmentDto, RenegotiateEnrollmentDto } from './dto/enrollment-financial.dto';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('enrollments')
export class EnrollmentFinancialController {
  constructor(private readonly enrollmentFinancialService: EnrollmentFinancialService) {}

  @Post(':id/transfer')
  transfer(
    @Param('id', ParseIntPipe)
    id: number,

    @Body()
    dto: TransferEnrollmentDto,

    @CurrentUser()
    user: User,
  ) {
    return this.enrollmentFinancialService.transfer(id, dto, user.userId);
  }

  @Post(':id/renegotiate')
  renegotiate(
    @Param('id', ParseIntPipe)
    id: number,

    @Body()
    dto: RenegotiateEnrollmentDto,

    @CurrentUser()
    user: User,
  ) {
    return this.enrollmentFinancialService.renegotiate(id, dto, user.userId);
  }
}
