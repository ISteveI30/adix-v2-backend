import { Injectable } from '@nestjs/common';

import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../database/prisma.service';
import { CreateAuditLogInput } from './audit.types';

@Injectable()
export class AuditService {
  constructor(
    private readonly prisma: PrismaService,
  ) {}

  async log(
    input: CreateAuditLogInput,
    transaction?: Prisma.TransactionClient,
  ): Promise<void> {
    const client = transaction ?? this.prisma;

    await client.auditLog.create({
      data: {
        module: input.module,
        action: input.action,
        entity: input.entity,
        entityId: input.entityId,
        previousData: input.previousData,
        newData: input.newData,
        description: input.description,
        performedBy: input.performedBy,
      },
      select: {
        id: true,
      },
    });
  }
}