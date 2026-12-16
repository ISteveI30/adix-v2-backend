import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import {
  SaveCalendarEventDto,
  CalendarEventStatusDto,
  QueryCalendarEventsDto,
} from './dto/academic-calendar.dto';

import { AcademicCalendarService } from './academic-calendar.service';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('attendance/calendar')
export class AcademicCalendarController {
  constructor(private readonly service: AcademicCalendarService) {}

  @Get()
  findAll(@Query() dto: QueryCalendarEventsDto) {
    return this.service.findAll(dto);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.service.findOne(id);
  }

  @Post()
  create(@Body() dto: SaveCalendarEventDto, @CurrentUser() user: User) {
    return this.service.create(dto, user.userId);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SaveCalendarEventDto,
    @CurrentUser() user: User,
  ) {
    return this.service.update(id, dto, user.userId);
  }

  @Patch(':id/status')
  updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CalendarEventStatusDto,
    @CurrentUser() user: User,
  ) {
    return this.service.updateStatus(id, dto, user.userId);
  }
}
