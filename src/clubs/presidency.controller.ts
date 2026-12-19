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
import { ApiZodBody } from '../common/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import { CreatePresidencyTransferDto } from './presidency.schemas';
import { PresidencyService } from './presidency.service';

@ApiTags('presidency')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class PresidencyController {
  constructor(private readonly presidency: PresidencyService) {}

  @Post('clubs/:clubId/presidency-transfers')
  @ApiZodBody(CreatePresidencyTransferDto)
  request(
    @CurrentUser() user: AuthUser,
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body() body: CreatePresidencyTransferDto,
  ) {
    return this.presidency.request(user.id, clubId, body.candidateId);
  }

  @Get('clubs/:clubId/presidency-transfers')
  list(@CurrentUser() user: AuthUser, @Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.presidency.listForClub(user.id, clubId);
  }

  @Post('presidency-transfers/:transferId/cancel')
  @HttpCode(HttpStatus.OK)
  cancel(
    @CurrentUser() user: AuthUser,
    @Param('transferId', ParseUUIDPipe) transferId: string,
  ) {
    return this.presidency.cancel(user.id, transferId);
  }
}
