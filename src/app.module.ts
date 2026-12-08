import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { AppController } from './app.controller';
import { AppService } from './app.service';

import { envValidationSchema } from './config/env.validation';
import { PrismaModule } from './database/prisma.module';
import { AuthModule } from './modules/auth/auth.module';
import { AuditModule } from './common/audit/audit.module';

import { AcademicPeriodsModule } from './modules/academic-periods/academic-periods.module';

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
  ],

  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}