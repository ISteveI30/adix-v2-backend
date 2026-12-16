import { Body, Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { CreatePaymentDto } from './dto/create-payment.dto';
import { PaymentsService } from './payments.service';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('payments')
export class PaymentsController {
  constructor(private readonly service: PaymentsService) {}

  @Post()
  create(@Body() dto: CreatePaymentDto, @CurrentUser() user: User) {
    return this.service.create(dto, user.userId);
  }

  @Get('operations/:operationCode')
  findOperation(
    @Param('operationCode', new ParseUUIDPipe({ version: '4' }))
    operationCode: string,
  ) {
    return this.service.findOperation(operationCode);
  }
}
