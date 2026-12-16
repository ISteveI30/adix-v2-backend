import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';
import { QuerySubjectsDto, SaveSubjectDto, SubjectStatusDto } from './dto/subject.dto';
import { SubjectsService } from './subjects.service';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('exams/subjects')
export class SubjectsController {
  constructor(private readonly subjects: SubjectsService) {}

  @Get()
  findAll(@Query() dto: QuerySubjectsDto) {
    return this.subjects.findAll(dto);
  }

  @Post()
  create(@Body() dto: SaveSubjectDto, @CurrentUser() user: User) {
    return this.subjects.save(null, dto, user.userId);
  }

  @Patch(':id')
  update(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SaveSubjectDto,
    @CurrentUser() user: User,
  ) {
    return this.subjects.save(id, dto, user.userId);
  }

  @Patch(':id/status')
  changeStatus(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: SubjectStatusDto,
    @CurrentUser() user: User,
  ) {
    return this.subjects.changeStatus(id, dto.isActive, user.userId);
  }
}
