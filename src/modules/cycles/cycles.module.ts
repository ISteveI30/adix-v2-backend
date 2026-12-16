import { Module } from '@nestjs/common';

import { CyclesController } from './cycles.controller';
import { CyclesService } from './cycles.service';
import { CycleGroupsService } from './cycle-groups.service';

@Module({
  controllers: [CyclesController],
  providers: [CyclesService, CycleGroupsService],
})
export class CyclesModule {}
