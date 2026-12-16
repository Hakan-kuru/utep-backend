import {
  Body,
  Controller,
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
  constructor(private readonly admin: AdminService) {}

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
}
