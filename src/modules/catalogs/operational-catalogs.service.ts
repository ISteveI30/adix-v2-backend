import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';

import {
  resolveAttendanceSchedule,
  validateAttendanceSchedule,
} from '../attendance/attendance-time.util';

import { CatalogQueryDto } from './dto/academic-catalogs.dto';

import { ShiftDto, ClassroomDto, PaymentMethodDto } from './dto/operational-catalogs.dto';

const shiftSelect = {
  id: true,
  code: true,
  name: true,
  earlyEntryTime: true,
  startTime: true,
  endTime: true,
  toleranceMinutes: true,
  isActive: true,
} satisfies Prisma.ShiftSelect;

const classroomSelect = {
  id: true,
  code: true,
  name: true,
  capacity: true,
  observations: true,
  isActive: true,
} satisfies Prisma.ClassroomSelect;

const paymentMethodSelect = {
  id: true,
  code: true,
  name: true,
  requiresReference: true,
  isActive: true,
} satisfies Prisma.PaymentMethodSelect;

function parseTime(value?: string | null) {
  return value ? new Date(`1970-01-01T${value}:00.000Z`) : null;
}

function formatShift(
  shift: Prisma.ShiftGetPayload<{
    select: typeof shiftSelect;
  }>,
) {
  return {
    ...shift,
    earlyEntryTime: shift.earlyEntryTime?.toISOString().slice(11, 16) ?? null,
    startTime: shift.startTime?.toISOString().slice(11, 16) ?? null,
    endTime: shift.endTime?.toISOString().slice(11, 16) ?? null,
  };
}

@Injectable()
export class OperationalCatalogsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async findShifts(dto: CatalogQueryDto) {
    const shifts = await this.prisma.shift.findMany({
      where: {
        isActive: dto.isActive,
      },
      select: shiftSelect,
      orderBy: { name: 'asc' },
    });

    return shifts.map(formatShift);
  }

  findClassrooms(dto: CatalogQueryDto) {
    return this.prisma.classroom.findMany({
      where: {
        isActive: dto.isActive,
      },
      select: classroomSelect,
      orderBy: { code: 'asc' },
    });
  }

  findPaymentMethods(dto: CatalogQueryDto) {
    return this.prisma.paymentMethod.findMany({
      where: {
        isActive: dto.isActive,
      },
      select: paymentMethodSelect,
      orderBy: { name: 'asc' },
    });
  }

  async saveShift(dto: ShiftDto, userId: string, id?: number) {
    if (!!dto.startTime !== !!dto.endTime) {
      throw new BadRequestException('Debes indicar ambas horas del turno.');
    }

    const data = {
      code: dto.code,
      name: dto.name,
      startTime: parseTime(dto.startTime),
      endTime: parseTime(dto.endTime),
      toleranceMinutes: dto.toleranceMinutes,
    };

    return this.prisma.$transaction(
      async (tx) => {
        const current =
          id === undefined
            ? null
            : await tx.shift.findUnique({
                where: { id },
                select: shiftSelect,
              });

        if (id !== undefined && !current) {
          throw new NotFoundException('El turno no existe.');
        }

        const earlyEntryTime =
          dto.earlyEntryTime === undefined
            ? data.startTime
              ? (current?.earlyEntryTime ?? null)
              : null
            : parseTime(dto.earlyEntryTime);

        const shiftData = { ...data, earlyEntryTime };

        if (!data.startTime && earlyEntryTime) {
          throw new BadRequestException(
            'Configura el inicio y la salida antes de indicar la entrada anticipada.',
          );
        }

        if (data.startTime && data.endTime) {
          validateAttendanceSchedule(resolveAttendanceSchedule(null, null, shiftData));
        }

        if (current) {
          const scheduleChanged =
            current.earlyEntryTime?.getTime() !== earlyEntryTime?.getTime() ||
            current.startTime?.getTime() !== data.startTime?.getTime() ||
            current.endTime?.getTime() !== data.endTime?.getTime() ||
            current.toleranceMinutes !== data.toleranceMinutes;

          if (scheduleChanged) {
            const groups = await tx.cycleGroup.findMany({
              where: {
                shiftId: current.id,
                isActive: true,
                cycle: { status: { in: ['ACTIVE', 'PLANNED'] } },
              },
              select: {
                name: true,
                earlyEntryTime: true,
                entryTime: true,
                exitTime: true,
                toleranceMinutes: true,
                cycle: { select: { attendanceDays: true } },
                schedules: {
                  select: {
                    dayOfWeek: true,
                    earlyEntryTime: true,
                    entryTime: true,
                    exitTime: true,
                    toleranceMinutes: true,
                  },
                },
              },
            });

            for (const group of groups) {
              for (const day of new Set([
                ...group.cycle.attendanceDays,
                ...group.schedules.map((schedule) => schedule.dayOfWeek),
              ])) {
                const specific =
                  group.schedules.find((schedule) => schedule.dayOfWeek === day) ?? null;
                const effective = resolveAttendanceSchedule(specific, group, shiftData);
                const previous = resolveAttendanceSchedule(specific, group, current);

                if (
                  !effective.entryTime &&
                  !effective.exitTime &&
                  !effective.earlyEntryTime &&
                  !previous.entryTime &&
                  !previous.exitTime &&
                  !previous.earlyEntryTime
                ) {
                  continue;
                }

                try {
                  validateAttendanceSchedule(effective);
                } catch (error) {
                  if (!(error instanceof BadRequestException)) {
                    throw error;
                  }
                  throw new BadRequestException(
                    `Grupo ${group.name}, día ${day}: ${error.message}`,
                  );
                }
              }
            }

            if (!data.startTime && current.startTime) {
              const enrollment = await tx.enrollment.findFirst({
                where: { shiftId: current.id, cycleGroupId: null, status: 'ACTIVE' },
                select: { id: true },
              });

              if (enrollment) {
                throw new BadRequestException(
                  'El turno tiene matrículas activas sin grupo. No puedes eliminar su horario.',
                );
              }
            }
          }
        }

        const saved =
          id === undefined
            ? await tx.shift.create({
                data: shiftData,
                select: shiftSelect,
              })
            : await tx.shift.update({
                where: { id },
                data: shiftData,
                select: shiftSelect,
              });

        const result = formatShift(saved);

        await this.auditService.log(
          {
            module: 'SETTINGS',
            action: current ? 'UPDATE' : 'CREATE',
            entity: 'shifts',
            entityId: saved.id,
            ...(current && {
              previousData: formatShift(current),
            }),
            newData: result,
            performedBy: userId,
          },
          tx,
        );

        return result;
      },
      {
        isolationLevel: 'Serializable',
      },
    );
  }

  async saveClassroom(dto: ClassroomDto, userId: string, id?: number) {
    const data = {
      code: dto.code,
      name: dto.name,
      capacity: dto.capacity ?? null,
      observations: dto.observations?.trim() || null,
    };

    return this.prisma.$transaction(
      async (tx) => {
        const current =
          id === undefined
            ? null
            : await tx.classroom.findUnique({
                where: { id },
                select: classroomSelect,
              });

        if (id !== undefined && !current) {
          throw new NotFoundException('El aula no existe.');
        }

        const saved =
          id === undefined
            ? await tx.classroom.create({
                data,
                select: classroomSelect,
              })
            : await tx.classroom.update({
                where: { id },
                data,
                select: classroomSelect,
              });

        await this.auditService.log(
          {
            module: 'SETTINGS',
            action: current ? 'UPDATE' : 'CREATE',
            entity: 'classrooms',
            entityId: saved.id,
            ...(current && { previousData: current }),
            newData: saved,
            performedBy: userId,
          },
          tx,
        );

        return saved;
      },
      {
        isolationLevel: 'Serializable',
      },
    );
  }

  async savePaymentMethod(dto: PaymentMethodDto, userId: string, id?: number) {
    const data = {
      code: dto.code,
      name: dto.name,
      requiresReference: dto.requiresReference,
    };

    return this.prisma.$transaction(
      async (tx) => {
        const current =
          id === undefined
            ? null
            : await tx.paymentMethod.findUnique({
                where: { id },
                select: paymentMethodSelect,
              });

        if (id !== undefined && !current) {
          throw new NotFoundException('El método de pago no existe.');
        }

        const saved =
          id === undefined
            ? await tx.paymentMethod.create({
                data,
                select: paymentMethodSelect,
              })
            : await tx.paymentMethod.update({
                where: { id },
                data,
                select: paymentMethodSelect,
              });

        await this.auditService.log(
          {
            module: 'SETTINGS',
            action: current ? 'UPDATE' : 'CREATE',
            entity: 'payment_methods',
            entityId: saved.id,
            ...(current && { previousData: current }),
            newData: saved,
            performedBy: userId,
          },
          tx,
        );

        return saved;
      },
      {
        isolationLevel: 'Serializable',
      },
    );
  }

  async updateShiftStatus(id: number, isActive: boolean, userId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.shift.findUnique({
          where: { id },
          select: shiftSelect,
        });

        if (!current) {
          throw new NotFoundException('El turno no existe.');
        }

        if (current.isActive === isActive) {
          return formatShift(current);
        }

        const saved = await tx.shift.update({
          where: { id },
          data: { isActive },
          select: shiftSelect,
        });

        await this.auditService.log(
          {
            module: 'SETTINGS',
            action: isActive ? 'RESTORE' : 'ARCHIVE',
            entity: 'shifts',
            entityId: id,
            previousData: { isActive: current.isActive },
            newData: { isActive },
            performedBy: userId,
          },
          tx,
        );

        return formatShift(saved);
      },
      {
        isolationLevel: 'Serializable',
      },
    );
  }

  async updateClassroomStatus(id: number, isActive: boolean, userId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.classroom.findUnique({
          where: { id },
          select: classroomSelect,
        });

        if (!current) {
          throw new NotFoundException('El aula no existe.');
        }

        if (current.isActive === isActive) {
          return current;
        }

        const saved = await tx.classroom.update({
          where: { id },
          data: { isActive },
          select: classroomSelect,
        });

        await this.auditService.log(
          {
            module: 'SETTINGS',
            action: isActive ? 'RESTORE' : 'ARCHIVE',
            entity: 'classrooms',
            entityId: id,
            previousData: { isActive: current.isActive },
            newData: { isActive },
            performedBy: userId,
          },
          tx,
        );

        return saved;
      },
      {
        isolationLevel: 'Serializable',
      },
    );
  }

  async updatePaymentMethodStatus(id: number, isActive: boolean, userId: string) {
    return this.prisma.$transaction(
      async (tx) => {
        const current = await tx.paymentMethod.findUnique({
          where: { id },
          select: paymentMethodSelect,
        });

        if (!current) {
          throw new NotFoundException('El método de pago no existe.');
        }

        if (current.isActive === isActive) {
          return current;
        }

        const saved = await tx.paymentMethod.update({
          where: { id },
          data: { isActive },
          select: paymentMethodSelect,
        });

        await this.auditService.log(
          {
            module: 'SETTINGS',
            action: isActive ? 'RESTORE' : 'ARCHIVE',
            entity: 'payment_methods',
            entityId: id,
            previousData: { isActive: current.isActive },
            newData: { isActive },
            performedBy: userId,
          },
          tx,
        );

        return saved;
      },
      {
        isolationLevel: 'Serializable',
      },
    );
  }
}
