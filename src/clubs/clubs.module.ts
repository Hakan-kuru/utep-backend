import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ClubAccessService } from './club-access.service';
import { ClubsController } from './clubs.controller';
import { ClubsService } from './clubs.service';
import { PresidencyController } from './presidency.controller';
import { PresidencyService } from './presidency.service';

@Module({
  imports: [AuthModule],
  controllers: [ClubsController, PresidencyController],
  providers: [ClubsService, ClubAccessService, PresidencyService],
  exports: [ClubAccessService, ClubsService, PresidencyService],
})
export class ClubsModule {}
