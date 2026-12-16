import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { CyclesService } from './cycles.service';
import { CycleGroupsService } from './cycle-groups.service';

import { CreateCycleDto, CycleDto, QueryCyclesDto, UpdateCycleStatusDto } from './dto/cycle.dto';

import { CycleGroupDto, UpdateCycleGroupStatusDto } from './dto/cycle-group.dto';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('cycles')
export class CyclesController {
  constructor(
    private readonly cyclesService: CyclesService,
    private readonly groupsService: CycleGroupsService,
  ) {}

  @Get()
  findAll(@Query() dto: QueryCyclesDto) {
    return this.cyclesService.findAll(dto);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.cyclesService.findOne(id);
  }

  @Post()
  create(@Body() dto: CreateCycleDto, @CurrentUser() user: User) {
    return this.cyclesService.create(dto, user.userId);
  }

  @Patch(':id')
  update(@Param('id', ParseIntPipe) id: number, @Body() dto: CycleDto, @CurrentUser() user: User) {
    return this.cyclesService.update(id, dto, user.userId);
  }

  @Patch(':id/status')
  updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateCycleStatusDto,
    @CurrentUser() user: User,
  ) {
    return this.cyclesService.updateStatus(id, dto.status, user.userId);
  }

  @Get(':cycleId/groups')
  findGroups(@Param('cycleId', ParseIntPipe) cycleId: number) {
    return this.groupsService.findAll(cycleId);
  }

  @Get(':cycleId/groups/:id')
  findGroup(
    @Param('cycleId', ParseIntPipe) cycleId: number,
    @Param('id', ParseIntPipe) id: number,
  ) {
    return this.groupsService.findOne(cycleId, id);
  }

  @Post(':cycleId/groups')
  createGroup(
    @Param('cycleId', ParseIntPipe) cycleId: number,
    @Body() dto: CycleGroupDto,
    @CurrentUser() user: User,
  ) {
    return this.groupsService.save(cycleId, dto, user.userId);
  }

  @Patch(':cycleId/groups/:id')
  updateGroup(
    @Param('cycleId', ParseIntPipe) cycleId: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CycleGroupDto,
    @CurrentUser() user: User,
  ) {
    return this.groupsService.save(cycleId, dto, user.userId, id);
  }

  @Patch(':cycleId/groups/:id/status')
  updateGroupStatus(
    @Param('cycleId', ParseIntPipe) cycleId: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateCycleGroupStatusDto,
    @CurrentUser() user: User,
  ) {
    return this.groupsService.updateStatus(cycleId, id, dto.isActive, user.userId);
  }
}
