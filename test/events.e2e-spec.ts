import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  ApplicationStatus,
  ApplicationType,
  ClubStatus,
  EventStatus,
  EventType,
} from '../generated/prisma/client';
import {
  cleanup,
  createUser,
  DAY,
  HOUR,
  loginAs,
  seedClub,
  Seed,
  seedUniversity,
  TestUser,
} from './helpers';

describe('Events (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = `e2e-events-${Date.now()}`;
  const http = () => app.getHttpServer();

  let seed: Seed;
  let manager: TestUser;
  let outsider: TestUser;
  let student: TestUser;
  let managerToken: string;
  let outsiderToken: string;
  let studentToken: string;
  let clubId: string;

  const window = (now = Date.now()) => ({
    applicationStartAt: new Date(now + HOUR),
    applicationEndAt: new Date(now + DAY),
    startAt: new Date(now + 2 * DAY),
    endAt: new Date(now + 2 * DAY + 2 * HOUR),
  });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    seed = await seedUniversity(prisma, tag);
    manager = await createUser(prisma, seed, tag, 'manager');
    outsider = await createUser(prisma, seed, tag, 'outsider');
    student = await createUser(prisma, seed, tag, 'student');
    clubId = await seedClub(prisma, seed, tag, manager.id);

    managerToken = await loginAs(app, manager);
    outsiderToken = await loginAs(app, outsider);
    studentToken = await loginAs(app, student);
  });

  afterAll(async () => {
    await cleanup(prisma, tag);
    await app.close();
  });

  const validBody = (overrides: Record<string, unknown> = {}) => {
    const w = window();
    return {
      name: `${tag} Workshop`,
      description: 'Hands-on session',
      eventType: EventType.PHYSICAL,
      location: 'Hall A',
      applicationType: ApplicationType.PUBLIC,
      capacity: 10,
      ...w,
      ...overrides,
    };
  };

  // Creates an event directly in the DB, for states the API cannot reach (already started, etc).
  const seedEvent = (overrides: Record<string, unknown>) =>
    prisma.event.create({
      data: {
        clubId,
        createdById: manager.id,
        name: `${tag} ${Math.random()}`,
        eventType: EventType.PHYSICAL,
        location: 'Hall B',
        applicationType: ApplicationType.PUBLIC,
        capacity: 10,
        status: EventStatus.PUBLISHED,
        ...window(),
        ...overrides,
      } as never,
    });

  it('lets a club manager create a PUBLISHED event', async () => {
    const res = await request(http())
      .post(`/clubs/${clubId}/events`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send(validBody())
      .expect(201);

    expect(res.body.status).toBe(EventStatus.PUBLISHED);
    expect(res.body.clubId).toBe(clubId);
    expect(res.body.createdById).toBe(manager.id);
  });

  it('rejects event creation by someone who is not a club manager', async () => {
    await request(http())
      .post(`/clubs/${clubId}/events`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send(validBody())
      .expect(403);
  });

  it('validates the date order and the type-specific fields', async () => {
    const w = window();
    await request(http())
      .post(`/clubs/${clubId}/events`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send(validBody({ startAt: w.applicationEndAt.toISOString(), endAt: w.startAt.toISOString() }))
      .expect(400);

    await request(http())
      .post(`/clubs/${clubId}/events`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send(validBody({ eventType: 'ONLINE', location: undefined }))
      .expect(400);

    await request(http())
      .post(`/clubs/${clubId}/events`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send(validBody({ capacity: 0 }))
      .expect(400);
  });

  it('lists events publicly and adds the viewer summary when logged in', async () => {
    const event = await seedEvent({ name: `${tag} Listed` });

    const anon = await request(http()).get('/events').expect(200);
    const found = anon.body.find((e: { id: string }) => e.id === event.id);
    expect(found).toBeDefined();
    expect(found.applicationStatus).toBeNull();

    const authed = await request(http())
      .get(`/events?clubId=${clubId}`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(authed.body.length).toBeGreaterThan(0);
    expect(authed.body[0]).toHaveProperty('attendanceStatus', null);
  });

  it('excludes past events when upcoming=true', async () => {
    const past = await seedEvent({
      name: `${tag} Past`,
      applicationStartAt: new Date(Date.now() - 3 * DAY),
      applicationEndAt: new Date(Date.now() - 2 * DAY),
      startAt: new Date(Date.now() - DAY),
      endAt: new Date(Date.now() - DAY + HOUR),
      status: EventStatus.COMPLETED,
    });
    const res = await request(http()).get('/events?upcoming=true').expect(200);
    expect(res.body.map((e: { id: string }) => e.id)).not.toContain(past.id);
  });

  it('returns the event detail, and 404 for an unknown event', async () => {
    const event = await seedEvent({ name: `${tag} Detail` });
    const res = await request(http()).get(`/events/${event.id}`).expect(200);
    expect(res.body.name).toBe(`${tag} Detail`);

    await request(http()).get('/events/00000000-0000-4000-8000-000000000000').expect(404);
  });

  it('refuses to change the name or event type after publishing', async () => {
    const event = await seedEvent({});
    await request(http())
      .patch(`/events/${event.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ name: 'Renamed' })
      .expect(400);
    await request(http())
      .patch(`/events/${event.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ eventType: 'ONLINE' })
      .expect(400);
  });

  it('lets a manager edit description and capacity before the event starts', async () => {
    const event = await seedEvent({});
    const res = await request(http())
      .patch(`/events/${event.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ description: 'Updated', capacity: 20 })
      .expect(200);

    expect(res.body.description).toBe('Updated');
    expect(res.body.capacity).toBe(20);
  });

  it('blocks edits from outsiders', async () => {
    const event = await seedEvent({});
    await request(http())
      .patch(`/events/${event.id}`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ description: 'Hijack' })
      .expect(403);
  });

  it('locks application type and capacity reduction once applications open', async () => {
    const opened = await seedEvent({
      applicationStartAt: new Date(Date.now() - HOUR),
      applicationEndAt: new Date(Date.now() + DAY),
      capacity: 10,
    });

    await request(http())
      .patch(`/events/${opened.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ applicationType: ApplicationType.APPROVAL_REQUIRED })
      .expect(409);

    await request(http())
      .patch(`/events/${opened.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ capacity: 5 })
      .expect(409);

    await request(http())
      .patch(`/events/${opened.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ capacity: 15 })
      .expect(200);
  });

  it('refuses any edit to an event that has already started', async () => {
    const started = await seedEvent({
      applicationStartAt: new Date(Date.now() - 2 * DAY),
      applicationEndAt: new Date(Date.now() - DAY),
      startAt: new Date(Date.now() - HOUR),
      endAt: new Date(Date.now() + HOUR),
    });
    await request(http())
      .patch(`/events/${started.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ description: 'Too late' })
      .expect(409);
  });

  it('cancels a published event once, and refuses a second cancel', async () => {
    const event = await seedEvent({});
    const res = await request(http())
      .post(`/events/${event.id}/cancel`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(res.body.status).toBe(EventStatus.CANCELLED);

    await request(http())
      .post(`/events/${event.id}/cancel`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(409);
  });

  it('deletes an event with no applications before applications open', async () => {
    const event = await seedEvent({});
    await request(http())
      .delete(`/events/${event.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(204);
    expect(await prisma.event.findUnique({ where: { id: event.id } })).toBeNull();
  });

  it('refuses to delete an event that has applications; cancel instead', async () => {
    const event = await seedEvent({});
    await prisma.application.create({
      data: { eventId: event.id, userId: student.id, status: ApplicationStatus.PENDING },
    });

    await request(http())
      .delete(`/events/${event.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(409);
  });

  it('shows onlineLink only to accepted students and club managers', async () => {
    const link = 'https://meet.example.com/secret-room';
    const online = await seedEvent({
      name: `${tag} Online`,
      eventType: EventType.ONLINE,
      location: null,
      onlineLink: link,
    });
    const path = `/events/${online.id}`;
    const linkOf = (res: { body: { onlineLink: string | null } }) => res.body.onlineLink;

    expect(linkOf(await request(http()).get(path).expect(200))).toBeNull();
    expect(
      linkOf(
        await request(http()).get(path).set('Authorization', `Bearer ${outsiderToken}`).expect(200),
      ),
    ).toBeNull();
    expect(
      linkOf(
        await request(http()).get(path).set('Authorization', `Bearer ${managerToken}`).expect(200),
      ),
    ).toBe(link);

    await prisma.application.create({
      data: { eventId: online.id, userId: student.id, status: ApplicationStatus.ACCEPTED },
    });
    expect(
      linkOf(
        await request(http()).get(path).set('Authorization', `Bearer ${studentToken}`).expect(200),
      ),
    ).toBe(link);

    // The same rule applies in the list.
    const list = await request(http())
      .get(`/events?clubId=${clubId}`)
      .expect(200);
    const anonymousEntry = list.body.find((e: { id: string }) => e.id === online.id);
    expect(anonymousEntry.onlineLink).toBeNull();
  });

  it('records a snapshot in the audit log when an event is deleted', async () => {
    const event = await seedEvent({ name: `${tag} Doomed` });
    await request(http())
      .delete(`/events/${event.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(204);

    const entry = await prisma.auditLog.findFirst({
      where: { action: 'EVENT_DELETED', entityType: 'Event', entityId: event.id },
    });
    expect(entry).not.toBeNull();
    expect(entry?.actorId).toBe(manager.id);
    expect((entry?.payload as { name: string }).name).toBe(`${tag} Doomed`);
  });

  it('hides events of a suspended club from the public but not from its managers', async () => {
    const event = await seedEvent({ name: `${tag} Suspended-event` });
    await prisma.club.update({ where: { id: clubId }, data: { status: ClubStatus.SUSPENDED } });
    try {
      const list = await request(http()).get('/events').expect(200);
      expect(list.body.map((e: { id: string }) => e.id)).not.toContain(event.id);

      await request(http()).get(`/events/${event.id}`).expect(404);
      await request(http())
        .get(`/events/${event.id}`)
        .set('Authorization', `Bearer ${outsiderToken}`)
        .expect(404);
      await request(http())
        .get(`/events/${event.id}`)
        .set('Authorization', `Bearer ${managerToken}`)
        .expect(200);
    } finally {
      await prisma.club.update({ where: { id: clubId }, data: { status: ClubStatus.APPROVED } });
    }
  });
});
