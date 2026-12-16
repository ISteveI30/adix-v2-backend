import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { InterestedService } from './interested.service';

import {
  BulkInterestedStatusDto,
  ConvertInterestedDto,
  InterestedDto,
  QueryInterestedDto,
  UpdateInterestedStatusDto,
} from './dto/interested.dto';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('interested')
export class InterestedController {
  constructor(private readonly interestedService: InterestedService) {}

  @Get()
  findAll(@Query() dto: QueryInterestedDto) {
    return this.interestedService.findAll(dto);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.interestedService.findOne(id);
  }

  @Post()
  create(@Body() dto: InterestedDto, @CurrentUser() user: User) {
    return this.interestedService.create(dto, user.userId);
  }

  @Patch('bulk/status')
  bulkUpdateStatus(@Body() dto: BulkInterestedStatusDto, @CurrentUser() user: User) {
    return this.interestedService.bulkUpdateStatus(dto.ids, dto.action, user.userId);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: InterestedDto,
    @CurrentUser() user: User,
  ) {
    return this.interestedService.update(id, dto, user.userId);
  }

  @Patch(':id/status')
  updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateInterestedStatusDto,
    @CurrentUser() user: User,
  ) {
    return this.interestedService.updateStatus(id, dto.action, user.userId);
  }

  @Post(':id/convert')
  convert(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ConvertInterestedDto,
    @CurrentUser() user: User,
  ) {
    return this.interestedService.convert(id, dto, user.userId);
  }
}
