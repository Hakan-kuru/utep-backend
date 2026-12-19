import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ApiZodBody, ApiZodQuery } from '../common/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import { ApplicationsService } from './applications.service';
import { RejectApplicationDto } from './applications.schemas';

@ApiTags('applications')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class ApplicationsController {
  constructor(private readonly applications: ApplicationsService) {}

  // ---- Student ----

  @Post('events/:eventId/applications')
  apply(
    @CurrentUser() user: AuthUser,
    @Param('eventId', ParseUUIDPipe) eventId: string,
  ) {
    return this.applications.apply(user.id, eventId);
  }

  @Get('me/applications')
  listMyApplications(@CurrentUser() user: AuthUser) {
    return this.applications.listMine(user.id);
  }

  @Get('events/:eventId/application')
  getMine(
    @CurrentUser() user: AuthUser,
    @Param('eventId', ParseUUIDPipe) eventId: string,
  ) {
    return this.applications.getMine(user.id, eventId);
  }

  @Post('events/:eventId/application/withdraw')
  withdraw(
    @CurrentUser() user: AuthUser,
    @Param('eventId', ParseUUIDPipe) eventId: string,
  ) {
    return this.applications.withdraw(user.id, eventId);
  }

  // ---- Club managers ----

  @Get('events/:eventId/applications')
  listForManager(
    @CurrentUser() user: AuthUser,
    @Param('eventId', ParseUUIDPipe) eventId: string,
  ) {
    return this.applications.listForManager(user.id, eventId);
  }

  @Post('applications/:applicationId/accept')
  @HttpCode(HttpStatus.OK)
  accept(
    @CurrentUser() user: AuthUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.applications.decide(user.id, applicationId, 'accept');
  }

  @Post('applications/:applicationId/reject')
  @ApiZodBody(RejectApplicationDto)
  @HttpCode(HttpStatus.OK)
  reject(
    @CurrentUser() user: AuthUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
    @Body() body: RejectApplicationDto,
  ) {
    return this.applications.decide(user.id, applicationId, 'reject', body.reason);
  }

  @Post('applications/:applicationId/waitlist')
  @HttpCode(HttpStatus.OK)
  waitlist(
    @CurrentUser() user: AuthUser,
    @Param('applicationId', ParseUUIDPipe) applicationId: string,
  ) {
    return this.applications.decide(user.id, applicationId, 'waitlist');
  }
}
