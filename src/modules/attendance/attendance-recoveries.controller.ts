import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import {
  ScheduleRecoveryDto,
  CancelRecoveryDto,
  QueryRecoveriesDto,
} from './dto/attendance-recovery.dto';

import { AttendanceRecoveriesService } from './attendance-recoveries.service';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('attendance/recoveries')
export class AttendanceRecoveriesController {
  constructor(private readonly service: AttendanceRecoveriesService) {}

  @Get()
  findAll(@Query() dto: QueryRecoveriesDto) {
    return this.service.findAll(dto);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.service.findOne(id);
  }

  @Post('schedule')
  @HttpCode(HttpStatus.OK)
  schedule(@Body() dto: ScheduleRecoveryDto, @CurrentUser() user: User) {
    return this.service.schedule(dto, user.userId);
  }

  @Post('immediate')
  @HttpCode(HttpStatus.OK)
  registerImmediate(@Body() dto: ScheduleRecoveryDto, @CurrentUser() user: User) {
    return this.service.registerImmediate(dto, user.userId);
  }

  @Post(':id/confirm')
  @HttpCode(HttpStatus.OK)
  confirm(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: User) {
    return this.service.confirm(id, user.userId);
  }

  @Post(':id/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CancelRecoveryDto,
    @CurrentUser() user: User,
  ) {
    return this.service.cancel(id, dto, user.userId);
  }
}
