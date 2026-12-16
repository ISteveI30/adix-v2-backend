import { Controller, Get, Query } from '@nestjs/common';

import { AttendanceReconciliationService } from './attendance-reconciliation.service';

import { QueryAttendanceReconciliationDto } from './dto/attendance-reconciliation.dto';

@Controller('attendance/reconciliation')
export class AttendanceReconciliationController {
  constructor(private readonly service: AttendanceReconciliationService) {}

  @Get('pending')
  findPending(@Query() dto: QueryAttendanceReconciliationDto) {
    return this.service.findPending(dto);
  }
}
