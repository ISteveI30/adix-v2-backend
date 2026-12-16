import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';

import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { AcademicCatalogsService } from './academic-catalogs.service';
import { OperationalCatalogsService } from './operational-catalogs.service';

import {
  AreaDto,
  CareerDto,
  CycleTypeDto,
  CatalogQueryDto,
  CareerQueryDto,
  CatalogStatusDto,
} from './dto/academic-catalogs.dto';

import { ShiftDto, ClassroomDto, PaymentMethodDto } from './dto/operational-catalogs.dto';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('catalogs')
export class CatalogsController {
  constructor(
    private readonly academic: AcademicCatalogsService,
    private readonly operational: OperationalCatalogsService,
  ) {}

  // Áreas

  @Get('areas')
  findAreas(@Query() dto: CatalogQueryDto) {
    return this.academic.findAreas(dto);
  }

  @Post('areas')
  createArea(@Body() dto: AreaDto, @CurrentUser() user: User) {
    return this.academic.saveArea(dto, user.userId);
  }

  @Patch('areas/:id')
  updateArea(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: AreaDto,
    @CurrentUser() user: User,
  ) {
    return this.academic.saveArea(dto, user.userId, id);
  }

  @Patch('areas/:id/status')
  updateAreaStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CatalogStatusDto,
    @CurrentUser() user: User,
  ) {
    return this.academic.updateAreaStatus(id, dto.isActive, user.userId);
  }

  // Carreras

  @Get('careers')
  findCareers(@Query() dto: CareerQueryDto) {
    return this.academic.findCareers(dto);
  }

  @Post('careers')
  createCareer(@Body() dto: CareerDto, @CurrentUser() user: User) {
    return this.academic.saveCareer(dto, user.userId);
  }

  @Patch('careers/:id')
  updateCareer(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CareerDto,
    @CurrentUser() user: User,
  ) {
    return this.academic.saveCareer(dto, user.userId, id);
  }

  @Patch('careers/:id/status')
  updateCareerStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CatalogStatusDto,
    @CurrentUser() user: User,
  ) {
    return this.academic.updateCareerStatus(id, dto.isActive, user.userId);
  }

  // Tipos de ciclo

  @Get('cycle-types')
  findCycleTypes(@Query() dto: CatalogQueryDto) {
    return this.academic.findCycleTypes(dto);
  }

  @Post('cycle-types')
  createCycleType(@Body() dto: CycleTypeDto, @CurrentUser() user: User) {
    return this.academic.saveCycleType(dto, user.userId);
  }

  @Patch('cycle-types/:id')
  updateCycleType(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CycleTypeDto,
    @CurrentUser() user: User,
  ) {
    return this.academic.saveCycleType(dto, user.userId, id);
  }

  @Patch('cycle-types/:id/status')
  updateCycleTypeStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CatalogStatusDto,
    @CurrentUser() user: User,
  ) {
    return this.academic.updateCycleTypeStatus(id, dto.isActive, user.userId);
  }

  // Turnos

  @Get('shifts')
  findShifts(@Query() dto: CatalogQueryDto) {
    return this.operational.findShifts(dto);
  }

  @Post('shifts')
  createShift(@Body() dto: ShiftDto, @CurrentUser() user: User) {
    return this.operational.saveShift(dto, user.userId);
  }

  @Patch('shifts/:id')
  updateShift(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ShiftDto,
    @CurrentUser() user: User,
  ) {
    return this.operational.saveShift(dto, user.userId, id);
  }

  @Patch('shifts/:id/status')
  updateShiftStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CatalogStatusDto,
    @CurrentUser() user: User,
  ) {
    return this.operational.updateShiftStatus(id, dto.isActive, user.userId);
  }

  // Aulas

  @Get('classrooms')
  findClassrooms(@Query() dto: CatalogQueryDto) {
    return this.operational.findClassrooms(dto);
  }

  @Post('classrooms')
  createClassroom(@Body() dto: ClassroomDto, @CurrentUser() user: User) {
    return this.operational.saveClassroom(dto, user.userId);
  }

  @Patch('classrooms/:id')
  updateClassroom(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ClassroomDto,
    @CurrentUser() user: User,
  ) {
    return this.operational.saveClassroom(dto, user.userId, id);
  }

  @Patch('classrooms/:id/status')
  updateClassroomStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CatalogStatusDto,
    @CurrentUser() user: User,
  ) {
    return this.operational.updateClassroomStatus(id, dto.isActive, user.userId);
  }

  // Métodos de pago

  @Get('payment-methods')
  findPaymentMethods(@Query() dto: CatalogQueryDto) {
    return this.operational.findPaymentMethods(dto);
  }

  @Post('payment-methods')
  createPaymentMethod(@Body() dto: PaymentMethodDto, @CurrentUser() user: User) {
    return this.operational.savePaymentMethod(dto, user.userId);
  }

  @Patch('payment-methods/:id')
  updatePaymentMethod(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: PaymentMethodDto,
    @CurrentUser() user: User,
  ) {
    return this.operational.savePaymentMethod(dto, user.userId, id);
  }

  @Patch('payment-methods/:id/status')
  updatePaymentMethodStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: CatalogStatusDto,
    @CurrentUser() user: User,
  ) {
    return this.operational.updatePaymentMethodStatus(id, dto.isActive, user.userId);
  }
}
