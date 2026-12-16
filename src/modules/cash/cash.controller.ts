import { Controller, Get, Query } from '@nestjs/common';

import { CashService } from './cash.service';

import { QueryCashMovementsDto, QueryCashSummaryDto } from './dto/query-cash.dto';

@Controller('cash')
export class CashController {
  constructor(private readonly cashService: CashService) {}

  @Get('summary')
  getSummary(@Query() dto: QueryCashSummaryDto) {
    return this.cashService.getSummary(dto);
  }

  @Get('movements')
  getMovements(@Query() dto: QueryCashMovementsDto) {
    return this.cashService.getMovements(dto);
  }
}
