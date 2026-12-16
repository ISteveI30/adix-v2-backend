import { Module } from '@nestjs/common';

import { EnrollmentsController } from './enrollments.controller';

import { EnrollmentsService } from './enrollments.service';

import { EnrollmentStatusController } from './enrollment-status.controller';

import { EnrollmentStatusService } from './enrollment-status.service';

import { EnrollmentFinancialController } from './enrollment-financial.controller';

import { EnrollmentFinancialService } from './enrollment-financial.service';

import { EnrollmentBalancesController } from './enrollment-balances.controller';

import { EnrollmentBalancesService } from './enrollment-balances.service';

@Module({
  controllers: [
    EnrollmentsController,
    EnrollmentStatusController,
    EnrollmentFinancialController,
    EnrollmentBalancesController,
  ],

  providers: [
    EnrollmentsService,
    EnrollmentStatusService,
    EnrollmentFinancialService,
    EnrollmentBalancesService,
  ],
})
export class EnrollmentsModule {}
