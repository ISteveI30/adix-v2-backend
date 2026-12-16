import { Body, Controller, Param, ParseUUIDPipe, Post } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { ReversePaymentDto } from './dto/reverse-payment.dto';

import { PaymentReversalService } from './payment-reversal.service';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('payments')
export class PaymentReversalController {
  constructor(private readonly reversalService: PaymentReversalService) {}

  @Post('operations/:operationCode/reverse')
  reverse(
    @Param(
      'operationCode',
      new ParseUUIDPipe({
        version: '4',
      }),
    )
    operationCode: string,

    @Body()
    dto: ReversePaymentDto,

    @CurrentUser()
    user: User,
  ) {
    return this.reversalService.reverse(operationCode, dto, user.userId);
  }
}
