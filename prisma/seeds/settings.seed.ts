import {
  PrismaClient,
  SettingCategory,
} from '../../src/generated/prisma/client';

export async function seedSettings(prisma: PrismaClient) {
  await prisma.setting.createMany({
    data: [
      {
        key: 'institution_name',
        value: 'Academia ADIX',
        category: SettingCategory.GENERAL,
        description: 'Nombre de la institución',
      },
      {
        key: 'institution_address',
        value: '',
        category: SettingCategory.GENERAL,
        description: 'Dirección de la institución',
      },
      {
        key: 'institution_phone',
        value: '',
        category: SettingCategory.GENERAL,
        description: 'Teléfono de contacto',
      },
      {
        key: 'timezone',
        value: 'America/Lima',
        category: SettingCategory.GENERAL,
        description: 'Zona horaria operativa',
      },
      {
        key: 'currency',
        value: 'PEN',
        category: SettingCategory.FINANCIAL,
        description: 'Moneda del sistema',
      },
      {
        key: 'payment_alert_days',
        value: 3,
        category: SettingCategory.FINANCIAL,
        description: 'Días de anticipación de vencimientos',
      },
      {
        key: 'student_code_prefix',
        value: 'ADX',
        category: SettingCategory.ACADEMIC,
        description: 'Prefijo del código de estudiante',
      },
      {
        key: 'receipt_prefix',
        value: 'REC',
        category: SettingCategory.DOCUMENTS,
        description: 'Prefijo de comprobantes internos',
      },
      {
        key: 'card_show_expiration_date',
        value: true,
        category: SettingCategory.DOCUMENTS,
        description: 'Mostrar vencimiento en carnet',
      },
    ],
    skipDuplicates: true,
  });

  console.log('Settings: OK');
}