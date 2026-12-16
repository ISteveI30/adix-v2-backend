import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { QuerySubjectsDto, SaveSubjectDto } from './dto/subject.dto';

const subjectSelect = {
  id: true,
  name: true,
  isActive: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.SubjectSelect;

@Injectable()
export class SubjectsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async findAll(dto: QuerySubjectsDto) {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 20;
    const where: Prisma.SubjectWhereInput = {
      isActive: dto.isActive,
      ...(dto.search?.trim() ? { name: { contains: dto.search.trim(), mode: 'insensitive' } } : {}),
    };
    const [data, total] = await this.prisma.$transaction(
      [
        this.prisma.subject.findMany({
          where,
          select: subjectSelect,
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
          skip: (page - 1) * limit,
          take: limit,
        }),
        this.prisma.subject.count({ where }),
      ],
      { isolationLevel: 'RepeatableRead' },
    );
    const totalPages = Math.ceil(total / limit);
    return {
      data,
      meta: {
        page,
        limit,
        total,
        totalPages,
        hasNextPage: page < totalPages,
        hasPreviousPage: page > 1,
      },
    };
  }

  async save(id: number | null, dto: SaveSubjectDto, userId: string) {
    const name = dto.name.trim();
    if (!name || name.length > 100) {
      throw new BadRequestException('El nombre del curso no es válido.');
    }
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const current =
            id === null
              ? null
              : await tx.subject.findUnique({ where: { id }, select: subjectSelect });
          if (id !== null && !current) {
            throw new NotFoundException('El curso no existe.');
          }
          if (current?.name === name) {
            return current;
          }
          const duplicate = await tx.subject.findFirst({
            where: {
              name: { equals: name, mode: 'insensitive' },
              ...(id !== null ? { id: { not: id } } : {}),
            },
            select: { id: true },
          });
          if (duplicate) {
            throw new ConflictException('Ya existe un curso con ese nombre.');
          }
          const saved = current
            ? await tx.subject.update({
                where: { id: current.id },
                data: { name },
                select: subjectSelect,
              })
            : await tx.subject.create({ data: { name }, select: subjectSelect });
          await this.audit.log(
            {
              module: 'EXAMS',
              action: current ? 'UPDATE' : 'CREATE',
              entity: 'Subject',
              entityId: saved.id,
              previousData: current ? { name: current.name } : undefined,
              newData: { name: saved.name },
              description: current ? 'Curso actualizado.' : 'Curso creado.',
              performedBy: userId,
            },
            tx,
          );
          return saved;
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        ['P2002', 'P2034'].includes(error.code)
      ) {
        throw new ConflictException(
          'El curso cambió durante la operación o ya existe. Vuelve a consultar.',
        );
      }
      throw error;
    }
  }

  async changeStatus(id: number, isActive: boolean, userId: string) {
    try {
      return await this.prisma.$transaction(
        async (tx) => {
          const current = await tx.subject.findUnique({ where: { id }, select: subjectSelect });
          if (!current) {
            throw new NotFoundException('El curso no existe.');
          }
          if (current.isActive === isActive) {
            return current;
          }
          const saved = await tx.subject.update({
            where: { id },
            data: { isActive },
            select: subjectSelect,
          });
          await this.audit.log(
            {
              module: 'EXAMS',
              action: isActive ? 'RESTORE' : 'ARCHIVE',
              entity: 'Subject',
              entityId: id,
              previousData: { isActive: current.isActive },
              newData: { isActive },
              description: isActive ? 'Curso restaurado.' : 'Curso archivado.',
              performedBy: userId,
            },
            tx,
          );
          return saved;
        },
        { isolationLevel: 'Serializable' },
      );
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
        throw new ConflictException('El curso cambió durante la operación. Vuelve a consultar.');
      }
      throw error;
    }
  }
}
