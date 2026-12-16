import { Controller, Get, Query } from '@nestjs/common';

import { QueryPaymentsDto } from './dto/query-payments.dto';

import { PaymentHistoryService } from './payment-history.service';

@Controller('payments')
export class PaymentHistoryController {
  constructor(private readonly historyService: PaymentHistoryService) {}

  @Get('history')
  findAll(@Query() dto: QueryPaymentsDto) {
    return this.historyService.findAll(dto);
  }
}
