import {
  Body,
  Controller,
  Delete,
  Get,
  Patch,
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
import { OptionalJwtGuard } from '../common/optional-jwt.guard';
import { ClubsService } from './clubs.service';
import { AddMemberDto, CreateClubDto, UpdateClubDto } from './clubs.schemas';

@ApiTags('clubs')
@Controller()
export class ClubsController {
  constructor(private readonly clubs: ClubsService) {}

  @Post('clubs')
  @ApiZodBody(CreateClubDto)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  apply(@CurrentUser() user: AuthUser, @Body() body: CreateClubDto) {
    return this.clubs.apply(user.id, body);
  }

  @Get('clubs')
  list() {
    return this.clubs.listApproved();
  }

  @Get('clubs/:clubId')
  @UseGuards(OptionalJwtGuard)
  findOne(
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @CurrentUser() user: AuthUser | null,
  ) {
    return this.clubs.findOne(clubId, user);
  }

  @Patch('clubs/:clubId')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @ApiZodBody(UpdateClubDto)
  updateInfo(
    @CurrentUser() user: AuthUser,
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body() body: UpdateClubDto,
  ) {
    return this.clubs.updateInfo(user.id, clubId, body);
  }

  @Get('me/managed-clubs')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  managedClubs(@CurrentUser() user: AuthUser) {
    return this.clubs.managedClubs(user.id);
  }

  @Get('me/follows')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  follows(@CurrentUser() user: AuthUser) {
    return this.clubs.followedClubs(user.id);
  }

  @Post('clubs/:clubId/follow')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async follow(
    @CurrentUser() user: AuthUser,
    @Param('clubId', ParseUUIDPipe) clubId: string,
  ) {
    await this.clubs.follow(user.id, clubId);
  }

  @Delete('clubs/:clubId/follow')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async unfollow(
    @CurrentUser() user: AuthUser,
    @Param('clubId', ParseUUIDPipe) clubId: string,
  ) {
    await this.clubs.unfollow(user.id, clubId);
  }

  @Post('clubs/:clubId/members')
  @ApiZodBody(AddMemberDto)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  addMember(
    @CurrentUser() user: AuthUser,
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Body() body: AddMemberDto,
  ) {
    return this.clubs.addMember(user.id, clubId, body);
  }

  @Delete('clubs/:clubId/membership')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  leave(
    @CurrentUser() user: AuthUser,
    @Param('clubId', ParseUUIDPipe) clubId: string,
  ) {
    return this.clubs.leave(user.id, clubId);
  }

  @Delete('clubs/:clubId/members/:userId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  async removeMember(
    @CurrentUser() user: AuthUser,
    @Param('clubId', ParseUUIDPipe) clubId: string,
    @Param('userId', ParseUUIDPipe) userId: string,
  ) {
    await this.clubs.removeMember(user.id, clubId, userId);
  }
}
