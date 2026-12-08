
import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type {
  AuthenticatedRequest,
} from '../../common/guards/clerk-auth.guard';

import { AcademicPeriodsService } from './academic-periods.service';

import {
  CreateAcademicPeriodDto,
  UpdateAcademicPeriodDto,
  QueryAcademicPeriodsDto,
  UpdateAcademicPeriodStatusDto,
} from './dto/academic-period.dto';

@Controller('academic-periods')
export class AcademicPeriodsController {
  constructor(
    private readonly academicPeriodsService: AcademicPeriodsService,
  ) {}

  @Get()
  findAll(
    @Query() dto: QueryAcademicPeriodsDto,
  ) {
    return this.academicPeriodsService.findAll(dto);
  }

  @Get('options')
  findOptions() {
    return this.academicPeriodsService.findOptions();
  }

  @Get(':id')
  findOne(
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.academicPeriodsService.findOne(id);
  }

  @Post()
  create(
    @Body() dto: CreateAcademicPeriodDto,

    @CurrentUser()
    user: NonNullable<AuthenticatedRequest['authUser']>,
  ) {
    return this.academicPeriodsService.create(
      dto,
      user.userId,
    );
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,

    @Body() dto: UpdateAcademicPeriodDto,

    @CurrentUser()
    user: NonNullable<AuthenticatedRequest['authUser']>,
  ) {
    return this.academicPeriodsService.update(
      id,
      dto,
      user.userId,
    );
  }

  @Patch(':id/status')
  updateStatus(
    @Param('id', ParseIntPipe) id: number,

    @Body() dto: UpdateAcademicPeriodStatusDto,

    @CurrentUser()
    user: NonNullable<AuthenticatedRequest['authUser']>,
  ) {
    return this.academicPeriodsService.updateStatus(
      id,
      dto.status,
      user.userId,
    );
  }
}
