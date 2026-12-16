import { Injectable, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../../database/prisma.service';
import { AuditService } from '../../common/audit/audit.service';
import { UpdateSettingsDto } from './dto/update-settings.dto';

const editableKeys = [
  'institution_name',
  'institution_address',
  'institution_phone',
  'payment_alert_days',
  'student_code_prefix',
  'receipt_prefix',
  'card_show_expiration_date',
] as const;

const settingKeys = [...editableKeys, 'timezone', 'currency'];

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly auditService: AuditService,
  ) {}

  async findAll() {
    const settings = await this.prisma.setting.findMany({
      where: {
        key: { in: settingKeys },
      },
      select: {
        key: true,
        value: true,
      },
    });

    return Object.fromEntries(settings.map(({ key, value }) => [key, value]));
  }

  async update(dto: UpdateSettingsDto, userId: string) {
    const keys = editableKeys.filter((key) => dto[key] !== undefined);

    if (keys.length === 0) {
      return this.findAll();
    }

    await this.prisma.$transaction(
      async (tx) => {
        const settings = await tx.setting.findMany({
          where: {
            key: { in: [...keys] },
          },
          select: {
            id: true,
            key: true,
            value: true,
          },
        });

        const settingsByKey = new Map(settings.map((setting) => [setting.key, setting]));

        for (const key of keys) {
          const value = dto[key];
          const current = settingsByKey.get(key);

          if (!current) {
            throw new NotFoundException(`El parámetro ${key} no existe.`);
          }

          if (value === undefined || current.value === value) {
            continue;
          }

          await tx.setting.update({
            where: { id: current.id },
            data: {
              value,
              updatedBy: userId,
            },
            select: { id: true },
          });

          await this.auditService.log(
            {
              module: 'SETTINGS',
              action: 'UPDATE',
              entity: 'settings',
              entityId: current.id,
              previousData: {
                key,
                value: current.value,
              },
              newData: {
                key,
                value,
              },
              performedBy: userId,
            },
            tx,
          );
        }
      },
      {
        isolationLevel: 'Serializable',
      },
    );

    return this.findAll();
  }
}
