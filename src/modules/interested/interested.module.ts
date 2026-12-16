import { Module } from '@nestjs/common';

import { StudentsModule } from '../students/students.module';

import { InterestedController } from './interested.controller';
import { InterestedService } from './interested.service';

@Module({
  imports: [StudentsModule],
  controllers: [InterestedController],
  providers: [InterestedService],
})
export class InterestedModule {}
