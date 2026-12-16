import { Module } from '@nestjs/common';
import { ClubsModule } from '../clubs/clubs.module';
import { ApplicationsController } from './applications.controller';
import { ApplicationsService } from './applications.service';
import { CapacityService } from './capacity.service';

@Module({
  imports: [ClubsModule],
  controllers: [ApplicationsController],
  providers: [ApplicationsService, CapacityService],
  exports: [CapacityService],
})
export class ApplicationsModule {}
