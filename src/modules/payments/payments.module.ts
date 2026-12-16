import { Module } from '@nestjs/common';

import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';

import { PaymentHistoryController } from './payment-history.controller';
import { PaymentHistoryService } from './payment-history.service';

import { PaymentReversalController } from './payment-reversal.controller';
import { PaymentReversalService } from './payment-reversal.service';

@Module({
  controllers: [PaymentsController, PaymentHistoryController, PaymentReversalController],

  providers: [PaymentsService, PaymentHistoryService, PaymentReversalService],
})
export class PaymentsModule {}
