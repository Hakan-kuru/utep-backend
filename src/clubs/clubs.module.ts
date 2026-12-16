import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { ClubAccessService } from './club-access.service';
import { ClubsController } from './clubs.controller';
import { ClubsService } from './clubs.service';

@Module({
  imports: [AuthModule],
  controllers: [ClubsController],
  providers: [ClubsService, ClubAccessService],
  exports: [ClubAccessService],
})
export class ClubsModule {}
