import { Body, Controller, Get, Patch } from '@nestjs/common';

import { CurrentUser } from '../../common/decorators/current-user.decorator';
import type { AuthenticatedRequest } from '../../common/guards/clerk-auth.guard';

import { SettingsService } from './settings.service';
import { UpdateSettingsDto } from './dto/update-settings.dto';

type User = NonNullable<AuthenticatedRequest['authUser']>;

@Controller('settings')
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  @Get()
  findAll() {
    return this.settingsService.findAll();
  }

  @Patch()
  update(@Body() dto: UpdateSettingsDto, @CurrentUser() user: User) {
    return this.settingsService.update(dto, user.userId);
  }
}
