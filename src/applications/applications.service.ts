import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationStatus,
  ApplicationType,
  ClubStatus,
  EventStatus,
} from '../../generated/prisma/client';
import { ClubAccessService } from '../clubs/club-access.service';
import { PrismaService } from '../prisma/prisma.service';
import { CapacityService } from './capacity.service';

const ACTIVE: ApplicationStatus[] = [
  ApplicationStatus.PENDING,
  ApplicationStatus.ACCEPTED,
  ApplicationStatus.WAITLISTED,
];

const applicationSelect = {
  id: true,
  eventId: true,
  userId: true,
  status: true,
  appliedAt: true,
  rejectionReason: true,
} as const;

const applicantSelect = {
  id: true,
  firstName: true,
  lastName: true,
  email: true,
  studentNumber: true,
} as const;

export type ManagerDecision = 'accept' | 'reject' | 'waitlist';

@Injectable()
export class ApplicationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ClubAccessService,
    private readonly capacity: CapacityService,
  ) {}

  // ---- Student (UC-01) ----

  apply(userId: string, eventId: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.capacity.lockEvent(tx, eventId);

      const event = await tx.event.findUnique({ where: { id: eventId } });
      if (!event) {
        throw new NotFoundException('Event not found');
      }
      if (event.status !== EventStatus.PUBLISHED) {
        throw new ConflictException('Event is not open for applications');
      }
      const club = await tx.club.findUnique({
        where: { id: event.clubId },
        select: { status: true },
      });
      if (club?.status !== ClubStatus.APPROVED) {
        throw new ConflictException('Event is not open for applications');
      }
      const now = Date.now();
      if (now >= event.startAt.getTime()) {
        throw new ConflictException('Event has already started');
      }
      if (now < event.applicationStartAt.getTime()) {
        throw new ConflictException('Applications are not open yet');
      }
      if (now > event.applicationEndAt.getTime()) {
        throw new ConflictException('The application period has ended');
      }

      const previous = await tx.application.findMany({
        where: { eventId, userId },
        select: { status: true },
      });
      if (previous.some((a) => ACTIVE.includes(a.status))) {
        throw new ConflictException('You already have an active application for this event');
      }
      if (previous.some((a) => a.status === ApplicationStatus.REJECTED)) {
        throw new ConflictException('Rejected applications cannot be resubmitted');
      }

      // PUBLIC: accepted immediately while seats are free, otherwise waitlisted.
      // APPROVAL_REQUIRED: always PENDING until a manager decides.
      let status: ApplicationStatus = ApplicationStatus.PENDING;
      if (event.applicationType === ApplicationType.PUBLIC) {
        const accepted = await this.capacity.countAccepted(tx, eventId);
        const hasSeat = event.capacity === null || accepted < event.capacity;
        status = hasSeat ? ApplicationStatus.ACCEPTED : ApplicationStatus.WAITLISTED;
      }

      return tx.application.create({
        data: { eventId, userId, status },
        select: applicationSelect,
      });
    });
  }

  // Every application the student has made, including withdrawn and rejected ones.
  listMine(userId: string) {
    return this.prisma.application.findMany({
      where: { userId },
      orderBy: { appliedAt: 'desc' },
      select: {
        ...applicationSelect,
        event: { select: { id: true, name: true, startAt: true, endAt: true, status: true } },
      },
    });
  }

  async getMine(userId: string, eventId: string) {
    const application = await this.prisma.application.findFirst({
      where: { eventId, userId },
      orderBy: { appliedAt: 'desc' },
      select: applicationSelect,
    });
    if (!application) {
      throw new NotFoundException('No application found for this event');
    }
    return application;
  }

  withdraw(userId: string, eventId: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.capacity.lockEvent(tx, eventId);

      const event = await tx.event.findUnique({
        where: { id: eventId },
        select: { status: true, startAt: true },
      });
      if (!event) {
        throw new NotFoundException('Event not found');
      }
      if (event.status !== EventStatus.PUBLISHED) {
        throw new ConflictException('Applications for this event cannot be withdrawn');
      }
      if (Date.now() >= event.startAt.getTime()) {
        throw new ConflictException('Applications cannot be withdrawn after the event starts');
      }

      const active = await tx.application.findFirst({
        where: { eventId, userId, status: { in: ACTIVE } },
        orderBy: { appliedAt: 'desc' },
      });
      if (!active) {
        throw new NotFoundException('No active application found for this event');
      }

      const withdrawn = await tx.application.update({
        where: { id: active.id },
        data: { status: ApplicationStatus.WITHDRAWN },
        select: applicationSelect,
      });

      // A freed seat goes to the first waitlisted applicant.
      if (active.status === ApplicationStatus.ACCEPTED) {
        await this.capacity.promoteFromWaitlist(tx, eventId);
      }
      return withdrawn;
    });
  }

  // ---- Club managers (UC-03) ----

  async listForManager(actorId: string, eventId: string) {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { clubId: true },
    });
    if (!event) {
      throw new NotFoundException('Event not found');
    }
    await this.access.assertManager(actorId, event.clubId);

    return this.prisma.application.findMany({
      where: { eventId },
      orderBy: { appliedAt: 'asc' },
      select: { ...applicationSelect, user: { select: applicantSelect } },
    });
  }

  decide(actorId: string, applicationId: string, action: ManagerDecision, reason?: string) {
    return this.prisma.$transaction(async (tx) => {
      const existing = await tx.application.findUnique({
        where: { id: applicationId },
        select: { eventId: true },
      });
      if (!existing) {
        throw new NotFoundException('Application not found');
      }
      await this.capacity.lockEvent(tx, existing.eventId);

      const application = await tx.application.findUniqueOrThrow({
        where: { id: applicationId },
        include: { event: true },
      });
      await this.access.assertManager(actorId, application.event.clubId);

      const event = application.event;
      if (event.status !== EventStatus.PUBLISHED) {
        throw new ConflictException('Decisions cannot be made for this event');
      }
      if (Date.now() >= event.startAt.getTime()) {
        throw new ConflictException('Decisions are locked after the event starts');
      }

      const from = application.status;
      let to: ApplicationStatus;

      if (action === 'accept') {
        if (from !== ApplicationStatus.PENDING && from !== ApplicationStatus.REJECTED) {
          throw this.invalidTransition(from, 'ACCEPTED');
        }
        if (event.capacity !== null) {
          const accepted = await this.capacity.countAccepted(tx, event.id);
          if (accepted >= event.capacity) {
            throw new ConflictException('The event is at full capacity');
          }
        }
        to = ApplicationStatus.ACCEPTED;
      } else if (action === 'reject') {
        if (from !== ApplicationStatus.PENDING && from !== ApplicationStatus.ACCEPTED) {
          throw this.invalidTransition(from, 'REJECTED');
        }
        to = ApplicationStatus.REJECTED;
      } else {
        // Waitlisting is a manager decision only for limited APPROVAL_REQUIRED events.
        if (from !== ApplicationStatus.PENDING) {
          throw this.invalidTransition(from, 'WAITLISTED');
        }
        if (event.applicationType !== ApplicationType.APPROVAL_REQUIRED || event.capacity === null) {
          throw new ConflictException(
            'Waitlisting is only available for limited APPROVAL_REQUIRED events',
          );
        }
        to = ApplicationStatus.WAITLISTED;
      }

      const updated = await tx.application.update({
        where: { id: applicationId },
        data: {
          status: to,
          rejectionReason: to === ApplicationStatus.REJECTED ? reason ?? null : null,
        },
        select: applicationSelect,
      });

      // Rejecting an accepted applicant frees a seat.
      if (from === ApplicationStatus.ACCEPTED) {
        await this.capacity.promoteFromWaitlist(tx, event.id);
      }
      return updated;
    });
  }

  private invalidTransition(from: ApplicationStatus, to: string): ConflictException {
    return new ConflictException(`Cannot change application from ${from} to ${to}`);
  }
}
