import { Controller, Get, Param, ParseIntPipe } from '@nestjs/common';

import { EnrollmentBalancesService } from './enrollment-balances.service';

@Controller('enrollments')
export class EnrollmentBalancesController {
  constructor(private readonly balancesService: EnrollmentBalancesService) {}

  @Get(':id/balances')
  findBalances(
    @Param('id', ParseIntPipe)
    id: number,
  ) {
    return this.balancesService.findBalances(id);
  }
}
