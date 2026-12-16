import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';
import { ExamParticipantsService } from './exam-participants.service';
import {
  AddExternalParticipantDto,
  AddInternalParticipantsDto,
  ChangeParticipantDiscountDto,
  ParticipantSelectionDto,
  QueryExamParticipantsDto,
} from './dto/exam-participant.dto';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('exams/:examId/participants')
export class ExamParticipantsController {
  constructor(private readonly participants: ExamParticipantsService) {}

  @Get()
  findAll(@Param('examId', ParseIntPipe) examId: number, @Query() dto: QueryExamParticipantsDto) {
    return this.participants.findAll(examId, dto);
  }

  @Post('load')
  load(@Param('examId', ParseIntPipe) examId: number, @CurrentUser() user: User) {
    return this.participants.load(examId, user.userId);
  }

  @Post('internal')
  addInternal(
    @Param('examId', ParseIntPipe) examId: number,
    @Body() dto: AddInternalParticipantsDto,
    @CurrentUser() user: User,
  ) {
    return this.participants.addInternal(examId, dto, user.userId);
  }

  @Post('external')
  addExternal(
    @Param('examId', ParseIntPipe) examId: number,
    @Body() dto: AddExternalParticipantDto,
    @CurrentUser() user: User,
  ) {
    return this.participants.addExternal(examId, dto, user.userId);
  }

  @Post('remove')
  remove(
    @Param('examId', ParseIntPipe) examId: number,
    @Body() dto: ParticipantSelectionDto,
    @CurrentUser() user: User,
  ) {
    return this.participants.remove(examId, dto, user.userId);
  }

  @Post('restore')
  restore(
    @Param('examId', ParseIntPipe) examId: number,
    @Body() dto: ParticipantSelectionDto,
    @CurrentUser() user: User,
  ) {
    return this.participants.restore(examId, dto, user.userId);
  }

  @Patch(':id/discount')
  discount(
    @Param('examId', ParseIntPipe) examId: number,
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: ChangeParticipantDiscountDto,
    @CurrentUser() user: User,
  ) {
    return this.participants.discount(examId, id, dto, user.userId);
  }
}
