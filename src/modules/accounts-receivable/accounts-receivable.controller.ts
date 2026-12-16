import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';

import { AccountsReceivableService } from './accounts-receivable.service';

import { QueryReceivablesDto } from './dto/query-receivables.dto';

@Controller('accounts-receivable')
export class AccountsReceivableController {
  constructor(private readonly service: AccountsReceivableService) {}

  @Get('students')
  findStudents(@Query() dto: QueryReceivablesDto) {
    return this.service.findStudents(dto);
  }

  @Get('students/:studentId')
  findStudentReceivables(
    @Param('studentId', ParseIntPipe)
    studentId: number,
  ) {
    return this.service.findStudentReceivables(studentId);
  }
}
