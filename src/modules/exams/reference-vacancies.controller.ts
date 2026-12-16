import { Body, Controller, Get, Param, ParseIntPipe, Patch } from '@nestjs/common';
import { IsInt, Min, Max, ValidateIf } from 'class-validator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';
import { ReferenceVacanciesService } from './reference-vacancies.service';

type User = NonNullable<AuthenticatedRequest['authUser']>;

export class SaveReferenceVacancyDto {
  @ValidateIf((object: SaveReferenceVacancyDto) => object.vacancies !== null)
  @IsInt()
  @Min(1)
  @Max(2147483647)
  vacancies!: number | null;
}

@Controller('reference-vacancies')
export class ReferenceVacanciesController {
  constructor(private readonly service: ReferenceVacanciesService) {}

  @Get()
  findAll() {
    return this.service.findAll();
  }

  @Patch(':careerId')
  save(
    @Param('careerId', ParseIntPipe) careerId: number,
    @Body() dto: SaveReferenceVacancyDto,
    @CurrentUser() user: User,
  ) {
    return this.service.save(careerId, dto.vacancies, user.userId);
  }
}
