import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { AppController } from './app.controller';
import { AppService } from './app.service';

import { envValidationSchema } from './config/env.validation';
import { PrismaModule } from './database/prisma.module';
import { AuthModule } from './modules/auth/auth.module';
import { AuditModule } from './common/audit/audit.module';

import { AcademicPeriodsModule } from './modules/academic-periods/academic-periods.module';
import { CatalogsModule } from './modules/catalogs/catalogs.module';
import { SettingsModule } from './modules/settings/settings.module';
import { CyclesModule } from './modules/cycles/cycles.module';
import { GuardiansModule } from './modules/guardians/guardians.module';
import { StudentsModule } from './modules/students/students.module';
import { InterestedModule } from './modules/interested/interested.module';
import { EnrollmentsModule } from './modules/enrollments/enrollments.module';
import { AccountsReceivableModule } from './modules/accounts-receivable/accounts-receivable.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { CashModule } from './modules/cash/cash.module';
import { AttendanceModule } from './modules/attendance/attendance.module';
import { ExamsModule } from './modules/exams/exams.module';
import { ReportsModule } from './modules/reports/reports.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      validationSchema: envValidationSchema,
    }),

    PrismaModule,
    AuthModule,
    AuditModule,
    AcademicPeriodsModule,
    CatalogsModule,
    SettingsModule,
    CyclesModule,
    GuardiansModule,
    StudentsModule,
    InterestedModule,
    EnrollmentsModule,
    AccountsReceivableModule,
    PaymentsModule,
    CashModule,
    AttendanceModule,
    ExamsModule,
    ReportsModule,
  ],

  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
