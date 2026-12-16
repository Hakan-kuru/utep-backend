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

describe('Applications (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = `e2e-apps-${Date.now()}`;
  const http = () => app.getHttpServer();

  let seed: Seed;
  let manager: TestUser;
  let s1: TestUser;
  let s2: TestUser;
  let s3: TestUser;
  let managerToken: string;
  let t1: string;
  let t2: string;
  let t3: string;
  let clubId: string;

  // Application window is open now; the event starts in two days.
  const openWindow = () => ({
    applicationStartAt: new Date(Date.now() - HOUR),
    applicationEndAt: new Date(Date.now() + DAY),
    startAt: new Date(Date.now() + 2 * DAY),
    endAt: new Date(Date.now() + 2 * DAY + 2 * HOUR),
  });

  const createEvent = (overrides: Record<string, unknown>) =>
    prisma.event.create({
      data: {
        clubId,
        createdById: manager.id,
        name: `${tag} ${Math.random()}`,
        eventType: EventType.PHYSICAL,
        location: 'Hall',
        applicationType: ApplicationType.PUBLIC,
        capacity: 1,
        status: EventStatus.PUBLISHED,
        ...openWindow(),
        ...overrides,
      } as never,
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    seed = await seedUniversity(prisma, tag);
    manager = await createUser(prisma, seed, tag, 'manager');
    s1 = await createUser(prisma, seed, tag, 's1');
    s2 = await createUser(prisma, seed, tag, 's2');
    s3 = await createUser(prisma, seed, tag, 's3');
    clubId = await seedClub(prisma, seed, tag, manager.id);

    managerToken = await loginAs(app, manager);
    t1 = await loginAs(app, s1);
    t2 = await loginAs(app, s2);
    t3 = await loginAs(app, s3);
  });

  afterAll(async () => {
    await cleanup(prisma, tag);
    await app.close();
  });

  it('requires authentication to apply', async () => {
    const event = await createEvent({});
    await request(http()).post(`/events/${event.id}/applications`).expect(401);
  });

  it('accepts a PUBLIC applicant while seats are free, waitlists the next one', async () => {
    const event = await createEvent({ capacity: 1 });

    const first = await request(http())
      .post(`/events/${event.id}/applications`)
      .set('Authorization', `Bearer ${t1}`)
      .expect(201);
    expect(first.body.status).toBe(ApplicationStatus.ACCEPTED);

    const second = await request(http())
      .post(`/events/${event.id}/applications`)
      .set('Authorization', `Bearer ${t2}`)
      .expect(201);
    expect(second.body.status).toBe(ApplicationStatus.WAITLISTED);
  });

  it('blocks a second active application for the same event', async () => {
    const event = await createEvent({ capacity: 5 });
    await request(http())
      .post(`/events/${event.id}/applications`)
      .set('Authorization', `Bearer ${t1}`)
      .expect(201);
    await request(http())
      .post(`/events/${event.id}/applications`)
      .set('Authorization', `Bearer ${t1}`)
      .expect(409);
  });

  it('refuses applications to events of a suspended club', async () => {
    const event = await createEvent({ capacity: 5 });
    await prisma.club.update({ where: { id: clubId }, data: { status: ClubStatus.SUSPENDED } });
    try {
      await request(http())
        .post(`/events/${event.id}/applications`)
        .set('Authorization', `Bearer ${t1}`)
        .expect(409);
    } finally {
      await prisma.club.update({ where: { id: clubId }, data: { status: ClubStatus.APPROVED } });
    }
  });

  it('refuses applications outside the application window', async () => {
    const notOpen = await createEvent({
      applicationStartAt: new Date(Date.now() + HOUR),
      applicationEndAt: new Date(Date.now() + DAY),
    });
    await request(http())
      .post(`/events/${notOpen.id}/applications`)
      .set('Authorization', `Bearer ${t1}`)
      .expect(409);
  });

  it('promotes the first waitlisted applicant when an accepted one withdraws', async () => {
    const event = await createEvent({ capacity: 1 });
    await request(http())
      .post(`/events/${event.id}/applications`)
      .set('Authorization', `Bearer ${t1}`)
      .expect(201);
    await request(http())
      .post(`/events/${event.id}/applications`)
      .set('Authorization', `Bearer ${t2}`)
      .expect(201);

    const withdrawn = await request(http())
      .post(`/events/${event.id}/application/withdraw`)
      .set('Authorization', `Bearer ${t1}`)
      .expect(201);
    expect(withdrawn.body.status).toBe(ApplicationStatus.WITHDRAWN);

    const promoted = await request(http())
      .get(`/events/${event.id}/application`)
      .set('Authorization', `Bearer ${t2}`)
      .expect(200);
    expect(promoted.body.status).toBe(ApplicationStatus.ACCEPTED);
  });

  it('lets a withdrawn student apply again while the window is open', async () => {
    const event = await createEvent({ capacity: 5 });
    await request(http())
      .post(`/events/${event.id}/applications`)
      .set('Authorization', `Bearer ${t1}`)
      .expect(201);
    await request(http())
      .post(`/events/${event.id}/application/withdraw`)
      .set('Authorization', `Bearer ${t1}`)
      .expect(201);

    const again = await request(http())
      .post(`/events/${event.id}/applications`)
      .set('Authorization', `Bearer ${t1}`)
      .expect(201);
    expect(again.body.status).toBe(ApplicationStatus.ACCEPTED);

    // The latest application is the one shown to the student.
    const mine = await request(http())
      .get(`/events/${event.id}/application`)
      .set('Authorization', `Bearer ${t1}`)
      .expect(200);
    expect(mine.body.id).toBe(again.body.id);
  });

  it('lists applications for managers only, oldest first', async () => {
    const event = await createEvent({ capacity: 1 });
    await request(http())
      .post(`/events/${event.id}/applications`)
      .set('Authorization', `Bearer ${t1}`)
      .expect(201);
    await request(http())
      .post(`/events/${event.id}/applications`)
      .set('Authorization', `Bearer ${t2}`)
      .expect(201);

    await request(http())
      .get(`/events/${event.id}/applications`)
      .set('Authorization', `Bearer ${t1}`)
      .expect(403);

    const res = await request(http())
      .get(`/events/${event.id}/applications`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(res.body.map((a: { user: { id: string } }) => a.user.id)).toEqual([s1.id, s2.id]);
  });

  it('rejecting an accepted applicant frees the seat for the waitlist', async () => {
    const event = await createEvent({ capacity: 1 });
    const accepted = await request(http())
      .post(`/events/${event.id}/applications`)
      .set('Authorization', `Bearer ${t1}`)
      .expect(201);
    const waiting = await request(http())
      .post(`/events/${event.id}/applications`)
      .set('Authorization', `Bearer ${t2}`)
      .expect(201);

    const rejected = await request(http())
      .post(`/applications/${accepted.body.id}/reject`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ reason: 'Schedule conflict' })
      .expect(200);
    expect(rejected.body.status).toBe(ApplicationStatus.REJECTED);
    expect(rejected.body.rejectionReason).toBe('Schedule conflict');

    const promoted = await prisma.application.findUnique({ where: { id: waiting.body.id } });
    expect(promoted?.status).toBe(ApplicationStatus.ACCEPTED);

    // A rejected student cannot apply again.
    await request(http())
      .post(`/events/${event.id}/applications`)
      .set('Authorization', `Bearer ${t1}`)
      .expect(409);
  });

  it('APPROVAL_REQUIRED applications start as PENDING and need a manager decision', async () => {
    const event = await createEvent({
      applicationType: ApplicationType.APPROVAL_REQUIRED,
      capacity: 1,
    });
    const pending = await request(http())
      .post(`/events/${event.id}/applications`)
      .set('Authorization', `Bearer ${t1}`)
      .expect(201);
    expect(pending.body.status).toBe(ApplicationStatus.PENDING);

    const second = await request(http())
      .post(`/events/${event.id}/applications`)
      .set('Authorization', `Bearer ${t2}`)
      .expect(201);
    expect(second.body.status).toBe(ApplicationStatus.PENDING);

    await request(http())
      .post(`/applications/${pending.body.id}/accept`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    // Seat taken: a second accept is refused.
    await request(http())
      .post(`/applications/${second.body.id}/accept`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(409);

    // Manager can waitlist on a limited APPROVAL_REQUIRED event.
    const waitlisted = await request(http())
      .post(`/applications/${second.body.id}/waitlist`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(waitlisted.body.status).toBe(ApplicationStatus.WAITLISTED);
  });

  it('refuses waitlisting on PUBLIC events and decisions by non-managers', async () => {
    const publicEvent = await createEvent({ capacity: 5 });
    const applied = await request(http())
      .post(`/events/${publicEvent.id}/applications`)
      .set('Authorization', `Bearer ${t1}`)
      .expect(201);

    await request(http())
      .post(`/applications/${applied.body.id}/waitlist`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(409);

    await request(http())
      .post(`/applications/${applied.body.id}/reject`)
      .set('Authorization', `Bearer ${t3}`)
      .send({})
      .expect(403);
  });

  it('locks decisions and withdrawals once the event has started', async () => {
    const started = await prisma.event.create({
      data: {
        clubId,
        createdById: manager.id,
        name: `${tag} started`,
        eventType: EventType.PHYSICAL,
        location: 'Hall',
        applicationType: ApplicationType.APPROVAL_REQUIRED,
        capacity: 5,
        status: EventStatus.PUBLISHED,
        applicationStartAt: new Date(Date.now() - 2 * DAY),
        applicationEndAt: new Date(Date.now() - DAY),
        startAt: new Date(Date.now() - HOUR),
        endAt: new Date(Date.now() + HOUR),
      },
    });
    const pending = await prisma.application.create({
      data: { eventId: started.id, userId: s1.id, status: ApplicationStatus.PENDING },
    });

    await request(http())
      .post(`/applications/${pending.id}/accept`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(409);
    await request(http())
      .post(`/events/${started.id}/application/withdraw`)
      .set('Authorization', `Bearer ${t1}`)
      .expect(409);
  });
});
