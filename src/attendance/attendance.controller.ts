import {
  Body,
  Controller,
  Get,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ApiZodBody, ApiZodQuery } from '../common/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import { AttendanceService } from './attendance.service';
import { ScanDto, UpdateAttendanceDto } from './attendance.schemas';

@ApiTags('attendance')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller()
export class AttendanceController {
  constructor(private readonly attendance: AttendanceService) {}

  @Get('me/attendance')
  listMyAttendance(@CurrentUser() user: AuthUser) {
    return this.attendance.listMine(user.id);
  }

  @Get('events/:eventId/attendance')
  list(
    @CurrentUser() user: AuthUser,
    @Param('eventId', ParseUUIDPipe) eventId: string,
  ) {
    return this.attendance.listForManager(user.id, eventId);
  }

  @Get('events/:eventId/attendance-qr')
  qr(
    @CurrentUser() user: AuthUser,
    @Param('eventId', ParseUUIDPipe) eventId: string,
  ) {
    return this.attendance.currentQr(user.id, eventId);
  }

  @Post('attendance/scan')
  @ApiZodBody(ScanDto)
  scan(@CurrentUser() user: AuthUser, @Body() body: ScanDto) {
    return this.attendance.scan(user.id, body.token);
  }

  @Patch('attendance/:attendanceId')
  @ApiZodBody(UpdateAttendanceDto)
  update(
    @CurrentUser() user: AuthUser,
    @Param('attendanceId', ParseUUIDPipe) attendanceId: string,
    @Body() body: UpdateAttendanceDto,
  ) {
    return this.attendance.update(user.id, attendanceId, body.status);
  }
}
