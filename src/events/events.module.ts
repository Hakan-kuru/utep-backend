import { Module } from '@nestjs/common';
import { ApplicationsModule } from '../applications/applications.module';
import { AttendanceModule } from '../attendance/attendance.module';
import { ClubsModule } from '../clubs/clubs.module';
import { EventLifecycleService } from './event-lifecycle.service';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';

@Module({
  imports: [ClubsModule, ApplicationsModule, AttendanceModule],
  controllers: [EventsController],
  providers: [EventsService, EventLifecycleService],
  exports: [EventsService],
})
export class EventsModule {}
