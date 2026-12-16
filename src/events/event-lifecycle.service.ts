import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AttendanceStatus, EventStatus } from '../../generated/prisma/client';
import { AttendanceService } from '../attendance/attendance.service';
import { PrismaService } from '../prisma/prisma.service';

// Runs every minute: creates attendance rows when events start, and completes
// events whose end time has passed (unrecorded attendance becomes NOT_ATTENDED).
@Injectable()
export class EventLifecycleService {
  private readonly logger = new Logger(EventLifecycleService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly attendance: AttendanceService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async tick(): Promise<void> {
    try {
      const now = new Date();
      await this.attendance.ensureForStartedEvents(now);
      await this.completeEndedEvents(now);
    } catch (error) {
      this.logger.error('Event lifecycle tick failed', error as Error);
    }
  }

  async completeEndedEvents(now: Date): Promise<number> {
    const ended = await this.prisma.event.findMany({
      where: { status: EventStatus.PUBLISHED, endAt: { lte: now } },
      select: { id: true },
    });
    if (ended.length === 0) {
      return 0;
    }
    const ids = ended.map((e) => e.id);

    await this.prisma.$transaction([
      this.prisma.attendance.updateMany({
        where: { status: null, application: { eventId: { in: ids } } },
        data: { status: AttendanceStatus.NOT_ATTENDED },
      }),
      this.prisma.event.updateMany({
        where: { id: { in: ids }, status: EventStatus.PUBLISHED },
        data: { status: EventStatus.COMPLETED },
      }),
    ]);
    return ids.length;
  }
}
