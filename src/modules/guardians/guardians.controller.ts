import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { GuardiansService } from './guardians.service';

import { GuardianDto, QueryGuardiansDto, UpdateGuardianStatusDto } from './dto/guardian.dto';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('guardians')
export class GuardiansController {
  constructor(private readonly guardiansService: GuardiansService) {}

  @Get()
  findAll(@Query() dto: QueryGuardiansDto) {
    return this.guardiansService.findAll(dto);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.guardiansService.findOne(id);
  }

  @Post()
  create(@Body() dto: GuardianDto, @CurrentUser() user: User) {
    return this.guardiansService.create(dto, user.userId);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: GuardianDto,
    @CurrentUser() user: User,
  ) {
    return this.guardiansService.update(id, dto, user.userId);
  }

  @Patch(':id/status')
  updateStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: UpdateGuardianStatusDto,
    @CurrentUser() user: User,
  ) {
    return this.guardiansService.updateStatus(id, dto.isActive, user.userId);
  }
}
