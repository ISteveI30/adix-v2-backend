import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { isExamWriteConflict } from './exam-write-conflict.util';

@Injectable()
export class ReferenceVacanciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  findAll() {
    return this.prisma.career.findMany({
      where: { isActive: true },
      select: { id: true, name: true, referenceVacancies: true, area: { select: { name: true } } },
      orderBy: { name: 'asc' },
    });
  }

  async save(id: number, vacancies: number | null, userId: string) {
    if (
      vacancies !== null &&
      (!Number.isInteger(vacancies) || vacancies < 1 || vacancies > 2147483647)
    ) {
      throw new BadRequestException(
        'Ingresa una cantidad entera positiva o deja las vacantes sin configurar.',
      );
    }
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const current = await tx.career.findUnique({
            where: { id },
            select: { id: true, isActive: true, referenceVacancies: true },
          });
          if (!current) throw new NotFoundException('La carrera no existe.');
          if (!current.isActive) throw new ConflictException('La carrera está inactiva.');
          if (current.referenceVacancies === vacancies)
            return { id, referenceVacancies: vacancies };
          const saved = await tx.career.update({
            where: { id },
            data: { referenceVacancies: vacancies },
            select: { id: true, referenceVacancies: true },
          });
          await this.audit.log(
            {
              module: 'EXAMS',
              action: 'UPDATE',
              entity: 'Career',
              entityId: id,
              previousData: { referenceVacancies: current.referenceVacancies },
              newData: { referenceVacancies: vacancies },
              description: 'Actualización de vacantes referenciales de carrera.',
              performedBy: userId,
            },
            tx,
          );
          return saved;
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (error) {
      if (isExamWriteConflict(error))
        throw new ConflictException('La carrera cambió durante la operación. Vuelve a consultar.');
      throw error;
    }
  }
}
