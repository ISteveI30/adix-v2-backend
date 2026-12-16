import { Module } from '@nestjs/common';

import { CatalogsController } from './catalogs.controller';
import { AcademicCatalogsService } from './academic-catalogs.service';
import { OperationalCatalogsService } from './operational-catalogs.service';

@Module({
  controllers: [CatalogsController],
  providers: [AcademicCatalogsService, OperationalCatalogsService],
})
export class CatalogsModule {}
