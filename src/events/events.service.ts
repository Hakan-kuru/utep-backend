import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  ApplicationStatus,
  AttendanceStatus,
  ClubStatus,
  EventStatus,
  Prisma,
  SystemRole,
} from '../../generated/prisma/client';
import type { AuthUser } from '../auth/decorators/current-user.decorator';
import { ClubAccessService, MANAGER_ROLES } from '../clubs/club-access.service';
import { CapacityService } from '../applications/capacity.service';
import { PrismaService } from '../prisma/prisma.service';
import { assertEventRules } from './event.rules';
import {
  CreateEventDto,
  ListEventsQueryDto,
  UpdateEventDto,
} from './events.schemas';

const eventSelect = {
  id: true,
  clubId: true,
  createdById: true,
  name: true,
  description: true,
  image: true,
  eventType: true,
  startAt: true,
  endAt: true,
  location: true,
  onlineLink: true,
  applicationStartAt: true,
  applicationEndAt: true,
  applicationType: true,
  capacity: true,
  status: true,
  createdAt: true,
  updatedAt: true,
} as const;

export interface MyEventSummary {
  applicationStatus: ApplicationStatus | null;
  attendanceStatus: AttendanceStatus | null;
}

const NO_SUMMARY: MyEventSummary = { applicationStatus: null, attendanceStatus: null };

@Injectable()
export class EventsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ClubAccessService,
    private readonly capacity: CapacityService,
  ) {}

  async create(userId: string, clubId: string, dto: CreateEventDto) {
    await this.access.assertManager(userId, clubId);

    const club = await this.prisma.club.findUnique({
      where: { id: clubId },
      select: { status: true },
    });
    if (!club) {
      throw new NotFoundException('Club not found');
    }
    if (club.status !== ClubStatus.APPROVED) {
      throw new ConflictException('Only approved clubs can publish events');
    }

    assertEventRules({
      eventType: dto.eventType,
      location: dto.location ?? null,
      onlineLink: dto.onlineLink ?? null,
      applicationStartAt: dto.applicationStartAt,
      applicationEndAt: dto.applicationEndAt,
      startAt: dto.startAt,
      endAt: dto.endAt,
    });

    return this.prisma.event.create({
      data: {
        ...dto,
        capacity: dto.capacity ?? null,
        clubId,
        createdById: userId,
        status: EventStatus.PUBLISHED,
      },
      select: eventSelect,
    });
  }

  // Lists non-cancelled events by default. Summaries are added for authenticated viewers.
  // Events of clubs that are not APPROVED (e.g. SUSPENDED) are hidden from everyone
  // except admins. Club managers reach them through the detail endpoint.
  async list(query: ListEventsQueryDto, viewer: AuthUser | null) {
    const viewerId = viewer?.id ?? null;
    const isAdmin = viewer?.systemRole === SystemRole.ADMIN;
    const where: Prisma.EventWhereInput = {
      status: query.status ?? { in: [EventStatus.PUBLISHED, EventStatus.COMPLETED] },
      ...(query.clubId ? { clubId: query.clubId } : {}),
      ...(query.upcoming ? { startAt: { gte: new Date() } } : {}),
      ...(isAdmin ? {} : { club: { status: ClubStatus.APPROVED } }),
    };

    const found = await this.prisma.event.findMany({
      where,
      orderBy: { startAt: 'asc' },
      skip: query.offset,
      take: query.limit,
      select: eventSelect,
    });
    const events = await this.hideOnlineLinks(found, viewerId);

    const summaries = viewerId
      ? await this.summaries(
          events.map((e) => e.id),
          viewerId,
        )
      : new Map<string, MyEventSummary>();

    return events.map((event) => ({
      ...event,
      ...(summaries.get(event.id) ?? NO_SUMMARY),
    }));
  }

  async findOne(eventId: string, viewer: AuthUser | null) {
    const viewerId = viewer?.id ?? null;
    const found = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: eventSelect,
    });
    if (!found) {
      throw new NotFoundException('Event not found');
    }
    const club = await this.prisma.club.findUnique({
      where: { id: found.clubId },
      select: { status: true },
    });
    if (club?.status !== ClubStatus.APPROVED) {
      const canSee =
        viewer?.systemRole === SystemRole.ADMIN ||
        (viewerId !== null && (await this.access.getActiveRole(viewerId, found.clubId)) !== null);
      if (!canSee) {
        throw new NotFoundException('Event not found');
      }
    }
    const [event] = await this.hideOnlineLinks([found], viewerId);
    const summary = viewerId
      ? (await this.summaries([eventId], viewerId)).get(eventId)
      : undefined;
    return { ...event, ...(summary ?? NO_SUMMARY) };
  }

  // onlineLink is visible only to students with an ACCEPTED application and to
  // managers of the club. Everyone else gets null.
  private async hideOnlineLinks<T extends { id: string; clubId: string; onlineLink: string | null }>(
    events: T[],
    viewerId: string | null,
  ): Promise<T[]> {
    if (!viewerId) {
      return events.map((e) => ({ ...e, onlineLink: null }));
    }
    const eventIds = events.map((e) => e.id);
    const clubIds = [...new Set(events.map((e) => e.clubId))];

    const [accepted, managed] = await Promise.all([
      this.prisma.application.findMany({
        where: { userId: viewerId, status: ApplicationStatus.ACCEPTED, eventId: { in: eventIds } },
        select: { eventId: true },
      }),
      this.prisma.clubMember.findMany({
        where: { userId: viewerId, leftAt: null, clubId: { in: clubIds }, role: { in: MANAGER_ROLES } },
        select: { clubId: true },
      }),
    ]);
    const acceptedEvents = new Set(accepted.map((a) => a.eventId));
    const managedClubs = new Set(managed.map((m) => m.clubId));

    return events.map((e) =>
      acceptedEvents.has(e.id) || managedClubs.has(e.clubId)
        ? e
        : { ...e, onlineLink: null },
    );
  }

  async update(userId: string, eventId: string, dto: UpdateEventDto) {
    const event = await this.findEventForManager(userId, eventId);
    if (event.status !== EventStatus.PUBLISHED) {
      throw new ConflictException('Only published events can be edited');
    }

    const changes = Object.fromEntries(
      Object.entries(dto).filter(([, value]) => value !== undefined),
    ) as Partial<UpdateEventDto>;
    if (Object.keys(changes).length === 0) {
      return event;
    }

    const now = Date.now();
    if (now >= event.startAt.getTime()) {
      throw new ConflictException('Event has already started and can no longer be edited');
    }
    const applicationsOpened = now >= event.applicationStartAt.getTime();
    if (
      applicationsOpened &&
      (changes.applicationType !== undefined || changes.applicationStartAt !== undefined)
    ) {
      throw new ConflictException(
        'Application type and start date are locked once applications open',
      );
    }

    const pick = <T>(next: T | undefined, current: T): T => (next === undefined ? current : next);
    assertEventRules({
      eventType: event.eventType,
      location: pick(dto.location, event.location),
      onlineLink: pick(dto.onlineLink, event.onlineLink),
      applicationStartAt: pick(dto.applicationStartAt, event.applicationStartAt),
      applicationEndAt: pick(dto.applicationEndAt, event.applicationEndAt),
      startAt: pick(dto.startAt, event.startAt),
      endAt: pick(dto.endAt, event.endAt),
    });

    if (changes.capacity !== undefined) {
      const next = changes.capacity;
      const isDecrease = next !== null && (event.capacity === null || next < event.capacity);
      if (isDecrease && applicationsOpened) {
        throw new ConflictException('Capacity cannot be reduced once applications open');
      }
      if (next !== null) {
        const accepted = await this.capacity.countAccepted(this.prisma, eventId);
        if (accepted > next) {
          throw new ConflictException(
            `Capacity cannot be below the number of accepted applicants (${accepted})`,
          );
        }
      }
    }

    return this.prisma.$transaction(async (tx) => {
      await this.capacity.lockEvent(tx, eventId);
      const updated = await tx.event.update({
        where: { id: eventId },
        data: changes as Prisma.EventUncheckedUpdateInput,
        select: eventSelect,
      });
      // A larger capacity lets waitlisted applicants in, oldest first.
      if (changes.capacity !== undefined) {
        await this.capacity.promoteFromWaitlist(tx, eventId);
      }
      return updated;
    });
  }

  async cancel(userId: string, eventId: string) {
    await this.findEventForManager(userId, eventId);
    return this.cancelEvent(eventId);
  }

  // Global admin intervention. Recorded in AuditLog with the admin as actor.
  async adminCancel(adminId: string, eventId: string) {
    const exists = await this.prisma.event.findUnique({ where: { id: eventId }, select: { id: true } });
    if (!exists) {
      throw new NotFoundException('Event not found');
    }
    const cancelled = await this.cancelEvent(eventId);
    await this.prisma.auditLog.create({
      data: { actorId: adminId, action: 'EVENT_CANCELLED_BY_ADMIN', entityType: 'Event', entityId: eventId },
    });
    return cancelled;
  }

  private cancelEvent(eventId: string) {
    return this.prisma.$transaction(async (tx) => {
      await this.capacity.lockEvent(tx, eventId);
      const event = await tx.event.findUniqueOrThrow({
        where: { id: eventId },
        select: { status: true, startAt: true },
      });
      if (event.status !== EventStatus.PUBLISHED) {
        throw new ConflictException('Only published events can be cancelled');
      }
      if (Date.now() >= event.startAt.getTime()) {
        throw new ConflictException('Events cannot be cancelled after they start');
      }
      return tx.event.update({
        where: { id: eventId },
        data: { status: EventStatus.CANCELLED },
        select: eventSelect,
      });
    });
  }

  // Physical delete: only before applications open and with no applications at all.
  // The deleted event is snapshotted into AuditLog so the removal stays traceable.
  async remove(userId: string, eventId: string): Promise<void> {
    const event = await this.findEventForManager(userId, eventId);
    if (event.status !== EventStatus.PUBLISHED) {
      throw new ConflictException('Only published events can be deleted');
    }
    if (Date.now() >= event.applicationStartAt.getTime()) {
      throw new ConflictException('Events cannot be deleted once applications open; cancel instead');
    }
    const applicationCount = await this.prisma.application.count({ where: { eventId } });
    if (applicationCount > 0) {
      throw new ConflictException('Events with applications cannot be deleted; cancel instead');
    }

    await this.prisma.$transaction([
      this.prisma.auditLog.create({
        data: {
          actorId: userId,
          action: 'EVENT_DELETED',
          entityType: 'Event',
          entityId: eventId,
          payload: JSON.parse(JSON.stringify(event)) as Prisma.InputJsonValue,
        },
      }),
      this.prisma.event.delete({ where: { id: eventId } }),
    ]);
  }

  private async findEventForManager(userId: string, eventId: string) {
    const event = await this.prisma.event.findUnique({
      where: { id: eventId },
      select: { ...eventSelect, clubId: true },
    });
    if (!event) {
      throw new NotFoundException('Event not found');
    }
    await this.access.assertManager(userId, event.clubId);
    return event;
  }

  // Latest application per event for the viewer, with the attendance outcome.
  private async summaries(eventIds: string[], userId: string) {
    const map = new Map<string, MyEventSummary>();
    if (eventIds.length === 0) {
      return map;
    }
    const applications = await this.prisma.application.findMany({
      where: { userId, eventId: { in: eventIds } },
      orderBy: { appliedAt: 'desc' },
      select: { eventId: true, status: true, attendance: { select: { status: true } } },
    });
    for (const app of applications) {
      if (!map.has(app.eventId)) {
        map.set(app.eventId, {
          applicationStatus: app.status,
          attendanceStatus: app.attendance?.status ?? null,
        });
      }
    }
    return map;
  }
}
