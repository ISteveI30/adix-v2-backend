import { Controller, Get, Query } from '@nestjs/common';
import { AttendanceReportDto, AttendanceRiskDto } from './dto/attendance-report.dto';
import { AttendanceReportsService } from './attendance-reports.service';

@Controller('reports/attendance')
export class AttendanceReportsController {
  constructor(private readonly service: AttendanceReportsService) {}

  @Get('overview')
  getOverview(@Query() dto: AttendanceReportDto) {
    return this.service.getOverview(dto);
  }

  @Get('risk')
  getRisk(@Query() dto: AttendanceRiskDto) {
    return this.service.getRisk(dto);
  }
}
