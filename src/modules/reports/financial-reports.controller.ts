import { Controller, Get, Query } from '@nestjs/common';
import {
  CashFlowReportDto,
  FinancialReportDto,
  OverdueReportDto,
} from './dto/financial-report.dto';
import { FinancialReportsService } from './financial-reports.service';

@Controller('reports/financial')
export class FinancialReportsController {
  constructor(private readonly service: FinancialReportsService) {}

  @Get('overview')
  getOverview(@Query() dto: FinancialReportDto) {
    return this.service.getOverview(dto);
  }

  @Get('cash-flow')
  getCashFlow(@Query() dto: CashFlowReportDto) {
    return this.service.getCashFlow(dto);
  }

  @Get('overdue')
  getOverdue(@Query() dto: OverdueReportDto) {
    return this.service.getOverdue(dto);
  }
}
