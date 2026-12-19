import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationStatus,
  AttendanceStatus,
  EventStatus,
} from '../../generated/prisma/client';
import { ClubAccessService } from '../clubs/club-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { issueQrToken, parseQrToken } from './qr-token';
import { BadRequestException } from '@nestjs/common';

const userSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  studentNumber: true,
} as const;

function isInProgress(event: { startAt: Date; endAt: Date }, now: number): boolean {
  return now >= event.startAt.getTime() && now <= event.endAt.getTime();
}

@Injectable()
export class AttendanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ClubAccessService,
  ) {}

  // Creates NULL attendance rows for ACCEPTED applications of events that have started.
  // Idempotent; called by the lifecycle job and lazily before reads and scans.
  async ensureForStartedEvents(now: Date, eventId?: string): Promise<number> {
    const applications = await this.prisma.application.findMany({
      where: {
        status: ApplicationStatus.ACCEPTED,
        attendance: { is: null },
        event: {
          ...(eventId ? { id: eventId } : {}),
          startAt: { lte: now },
          status: { in: [EventStatus.PUBLISHED, EventStatus.COMPLETED] },
        },
      },
      select: { id: true },
    });
    if (applications.length === 0) {
      return 0;
    }
    const result = await this.prisma.attendance.createMany({
      data: applications.map((a) => ({ applicationId: a.id })),
      skipDuplicates: true,
    });
    return result.count;
  }

  async listForManager(actorId: string, eventId: string) {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { clubId: true, startAt: true },
    });
    if (!event) {
      throw new NotFoundException('Event not found');
    }
    await this.access.assertManager(actorId, event.clubId);
    await this.ensureForStartedEvents(new Date(), eventId);

    return this.prisma.attendance.findMany({
      where: { application: { eventId, status: ApplicationStatus.ACCEPTED } },
      orderBy: { application: { appliedAt: 'asc' } },
      select: {
        id: true,
        status: true,
        application: {
          select: { id: true, status: true, user: { select: userSelect } },
        },
      },
    });
  }

  // The student's own attendance records, newest event first.
  listMine(userId: string) {
    return this.prisma.attendance.findMany({
      where: { application: { userId } },
      orderBy: { application: { event: { startAt: 'desc' } } },
      select: {
        id: true,
        status: true,
        application: {
          select: {
            id: true,
            event: { select: { id: true, name: true, startAt: true, endAt: true } },
          },
        },
      },
    });
  }

  // Manager corrections. NULL → NOT_ATTENDED is reserved for the system.
  async update(actorId: string, attendanceId: string, status: 'ATTENDED' | 'NOT_ATTENDED') {
    const attendance = await this.prisma.attendance.findUnique({
      where: { id: attendanceId },
      include: { application: { include: { event: { select: { clubId: true, status: true } } } } },
    });
    if (!attendance) {
      throw new NotFoundException('Attendance record not found');
    }
    const event = attendance.application.event;
    await this.access.assertManager(actorId, event.clubId);
    if (event.status === EventStatus.CANCELLED) {
      throw new ConflictException('Attendance cannot be changed for a cancelled event');
    }

    const from = attendance.status;
    if (from === status) {
      return attendance;
    }
    if (status === AttendanceStatus.NOT_ATTENDED && from === null) {
      throw new ConflictException('Attendance can only become NOT_ATTENDED after the event completes');
    }

    return this.prisma.attendance.update({
      where: { id: attendanceId },
      data: { status },
      select: { id: true, status: true },
    });
  }

  // The rotating QR code shown on the club's screen during the event.
  async currentQr(actorId: string, eventId: string) {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { clubId: true, status: true, startAt: true, endAt: true },
    });
    if (!event) {
      throw new NotFoundException('Event not found');
    }
    await this.access.assertManager(actorId, event.clubId);
    if (event.status !== EventStatus.PUBLISHED || !isInProgress(event, Date.now())) {
      throw new ConflictException('QR code is only available while the event is in progress');
    }
    return issueQrToken(eventId, Date.now());
  }

  // Student scans the QR code: NULL → ATTENDED.
  async scan(userId: string, token: string) {
    const now = new Date();
    const eventId = parseQrToken(token, now.getTime());
    if (!eventId) {
      throw new BadRequestException('QR code is invalid or expired');
    }

    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { status: true, startAt: true, endAt: true },
    });
    if (!event || event.status !== EventStatus.PUBLISHED) {
      throw new ConflictException('Event is not open for attendance');
    }
    if (!isInProgress(event, now.getTime())) {
      throw new ConflictException('Event is not in progress');
    }

    const application = await this.prisma.application.findFirst({
      where: { eventId, userId, status: ApplicationStatus.ACCEPTED },
      select: { id: true },
    });
    if (!application) {
      throw new ForbiddenException('Only accepted applicants can check in');
    }

    await this.ensureForStartedEvents(now, eventId);
    const attendance = await this.prisma.attendance.findUnique({
      where: { applicationId: application.id },
      select: { id: true, status: true },
    });
    if (!attendance) {
      throw new ConflictException('Attendance record is not available yet');
    }

    if (attendance.status === AttendanceStatus.ATTENDED) {
      return { id: attendance.id, status: attendance.status, alreadyRecorded: true };
    }
    if (attendance.status === AttendanceStatus.NOT_ATTENDED) {
      throw new ConflictException('Attendance was already recorded as not attended');
    }

    // Guard with status = NULL so a concurrent scan cannot double-apply.
    await this.prisma.attendance.updateMany({
      where: { id: attendance.id, status: null },
      data: { status: AttendanceStatus.ATTENDED },
    });
    return { id: attendance.id, status: AttendanceStatus.ATTENDED, alreadyRecorded: false };
  }
}
