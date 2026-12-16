import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';
import { ChangeExamStatusDto, QueryExamsDto, SaveExamDto } from './dto/exam.dto';
import { ExamsService } from './exams.service';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('exams')
export class ExamsController {
  constructor(private readonly exams: ExamsService) {}

  @Get()
  findAll(@Query() dto: QueryExamsDto) {
    return this.exams.findAll(dto);
  }

  @Get(':id')
  findOne(@Param('id', ParseIntPipe) id: number) {
    return this.exams.findOne(id);
  }

  @Post()
  create(@Body() dto: SaveExamDto, @CurrentUser() user: User) {
    return this.exams.save(null, dto, user.userId);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SaveExamDto,
    @CurrentUser() user: User,
  ) {
    return this.exams.save(id, dto, user.userId);
  }

  @Patch(':id/status')
  changeStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ChangeExamStatusDto,
    @CurrentUser() user: User,
  ) {
    return this.exams.changeStatus(id, dto, user.userId);
  }
}
