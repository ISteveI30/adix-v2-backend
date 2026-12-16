import { Module } from '@nestjs/common';

import { AttendanceController } from './attendance.controller';
import { AttendanceService } from './attendance.service';

import { AttendanceSchedulesController } from './attendance-schedules.controller';
import { AttendanceSchedulesService } from './attendance-schedules.service';

import { AttendanceAbsencesController } from './attendance-absences.controller';
import { AttendanceAbsencesService } from './attendance-absences.service';

import { AttendanceJustificationsController } from './attendance-justifications.controller';
import { AttendanceJustificationsService } from './attendance-justifications.service';

import { AttendanceRollCallController } from './attendance-roll-call.controller';
import { AttendanceRollCallService } from './attendance-roll-call.service';

import { AttendanceRecoveriesController } from './attendance-recoveries.controller';
import { AttendanceRecoveriesService } from './attendance-recoveries.service';

import { AttendanceCorrectionsController } from './attendance-corrections.controller';
import { AttendanceCorrectionsService } from './attendance-corrections.service';

import { AcademicCalendarController } from './academic-calendar.controller';
import { AcademicCalendarService } from './academic-calendar.service';

import { AttendanceReconciliationController } from './attendance-reconciliation.controller';
import { AttendanceReconciliationService } from './attendance-reconciliation.service';

import { AttendanceRegularizationController } from './attendance-regularization.controller';
import { AttendanceRegularizationService } from './attendance-regularization.service';

@Module({
  controllers: [
    AttendanceController,
    AttendanceSchedulesController,
    AttendanceAbsencesController,
    AttendanceJustificationsController,
    AttendanceRollCallController,
    AttendanceRecoveriesController,
    AttendanceCorrectionsController,
    AcademicCalendarController,
    AttendanceReconciliationController,
    AttendanceRegularizationController,
  ],

  providers: [
    AttendanceService,
    AttendanceSchedulesService,
    AttendanceAbsencesService,
    AttendanceJustificationsService,
    AttendanceRollCallService,
    AttendanceRecoveriesService,
    AttendanceCorrectionsService,
    AcademicCalendarService,
    AttendanceReconciliationService,
    AttendanceRegularizationService,
  ],
})
export class AttendanceModule {}
