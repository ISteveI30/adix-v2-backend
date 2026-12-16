import { Body, Controller, HttpCode, Post } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { AttendanceRegularizationService } from './attendance-regularization.service';

import { SaveAttendanceRegularizationDto } from './dto/attendance-regularization.dto';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('attendance/regularization')
export class AttendanceRegularizationController {
  constructor(private readonly service: AttendanceRegularizationService) {}

  @Post()
  @HttpCode(200)
  save(@Body() dto: SaveAttendanceRegularizationDto, @CurrentUser() user: User) {
    return this.service.save(dto, user.userId);
  }
}
