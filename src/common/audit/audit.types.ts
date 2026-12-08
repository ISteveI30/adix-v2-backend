import {
  AuditAction,
  AuditModule,
  Prisma,
} from '../../generated/prisma/client';

export interface CreateAuditLogInput {
  module: AuditModule;
  action: AuditAction;
  entity: string;
  entityId?: number;
  previousData?: Prisma.InputJsonValue;
  newData?: Prisma.InputJsonValue;
  description?: string;
  performedBy: string;
}