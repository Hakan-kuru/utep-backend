import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { ApiZodBody, ApiZodQuery } from '../common/swagger';
import { SystemRole } from '../../generated/prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import { PresidencyService } from '../clubs/presidency.service';
import { ClubsService } from '../clubs/clubs.service';
import { AddMemberDto } from '../clubs/clubs.schemas';
import { EventsService } from '../events/events.service';
import { AdminService } from './admin.service';
import {
  CreateDepartmentDto,
  CreateFacultyDto,
  CreateUniversityDto,
  ListClubsQueryDto,
} from './admin.schemas';

@ApiTags('admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(SystemRole.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly admin: AdminService,
    private readonly presidency: PresidencyService,
    private readonly clubs: ClubsService,
    private readonly events: EventsService,
  ) {}

  @Post('universities')
  @ApiZodBody(CreateUniversityDto)
  createUniversity(@Body() body: CreateUniversityDto) {
    return this.admin.createUniversity(body.name);
  }

  @Post('universities/:universityId/faculties')
  @ApiZodBody(CreateFacultyDto)
  createFaculty(
    @Param('universityId', ParseUUIDPipe) universityId: string,
    @Body() body: CreateFacultyDto,
  ) {
    return this.admin.createFaculty(universityId, body.name);
  }

  @Post('faculties/:facultyId/departments')
  @ApiZodBody(CreateDepartmentDto)
  createDepartment(
    @Param('facultyId', ParseUUIDPipe) facultyId: string,
    @Body() body: CreateDepartmentDto,
  ) {
    return this.admin.createDepartment(facultyId, body.name);
  }

  @Get('clubs')
  @ApiZodQuery(ListClubsQueryDto)
  listClubs(@Query() query: ListClubsQueryDto) {
    return this.admin.listClubs(query.status);
  }

  @Post('clubs/:clubId/approve')
  approveClub(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.admin.approveClub(clubId);
  }

  @Post('clubs/:clubId/reject')
  rejectClub(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.admin.rejectClub(clubId);
  }

  @Post('clubs/:clubId/suspend')
  @HttpCode(HttpStatus.OK)
  suspendClub(@Param('clubId', ParseUUIDPipe) clubId: string) {
    return this.admin.suspendClub(clubId);
  }

  @Get('presidency-transfers')
  pendingPresidencyTransfers() {
    return this.presidency.listPending();
  }

  @Post('presidency-transfers/:transferId/approve')
  @HttpCode(HttpStatus.OK)
  approvePresidencyTransfer(
    @CurrentUser() user: AuthUser,
    @Param('transferId', ParseUUIDPipe) transferId: string,
  ) {
    return this.presidency.approve(user.id, transferId);
  }

  @Post('presidency-transfers/:transferId/reject')
  @HttpCode(HttpStatus.OK)
  rejectPresidencyTransfer(
    @CurrentUser() user: AuthUser,
    @Param('transferId', ParseUUIDPipe) transferId: string,
  ) {
    return this.presidency.reject(user.id, transferId);
  }

  @Post('events/:eventId/cancel')
  @HttpCode(HttpStatus.OK)
  cancelEvent(
    @CurrentUser() user: AuthUser,
    @Param('eventId', ParseUUIDPipe) eventId: string,
  ) {
    return this.events.adminCancel(user.id, eventId);
  }

  @Post('clubs/:clubId/members')
  @HttpCode(HttpStatus.CREATED)
  @ApiZodBody(AddMemberDto)
  setClubMember(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body() body: AddMemberDto,
  ) {
    return this.clubs.adminSetMember(clubId, body);
  }

  @Delete('clubs/:clubId/members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  removeClubMember(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    return this.clubs.adminRemoveMember(clubId, userId);
  }
}
