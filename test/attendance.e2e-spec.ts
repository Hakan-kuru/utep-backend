import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { EventLifecycleService } from '../src/events/event-lifecycle.service';
import { PrismaService } from '../src/prisma/prisma.service';
import {
  ApplicationStatus,
  ApplicationType,
  AttendanceStatus,
  EventStatus,
  EventType,
} from '../generated/prisma/client';
import {
  cleanup,
  createUser,
  HOUR,
  loginAs,
  seedClub,
  Seed,
  seedUniversity,
  TestUser,
} from './helpers';

describe('Attendance (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = `e2e-att-${Date.now()}`;
  const http = () => app.getHttpServer();

  let seed: Seed;
  let manager: TestUser;
  let student: TestUser;
  let completedStudent: TestUser;
  let outsider: TestUser;
  let managerToken: string;
  let studentToken: string;
  let outsiderToken: string;
  let clubId: string;

  let inProgress: { id: string };
  let ended: { id: string };
  let attendanceOfStudent: string;

  const event = (overrides: Record<string, unknown>) =>
    prisma.event.create({
      data: {
        clubId,
        createdById: manager.id,
        name: `${tag} ${Math.random()}`,
        eventType: EventType.PHYSICAL,
        location: 'Hall',
        applicationType: ApplicationType.PUBLIC,
        capacity: 10,
        status: EventStatus.PUBLISHED,
        applicationStartAt: new Date(Date.now() - 3 * HOUR * 24),
        applicationEndAt: new Date(Date.now() - 2 * HOUR * 24),
        startAt: new Date(Date.now() - 10 * 60_000),
        endAt: new Date(Date.now() + HOUR),
        ...overrides,
      } as never,
    });

  const accept = (eventId: string, userId: string) =>
    prisma.application.create({
      data: { eventId, userId, status: ApplicationStatus.ACCEPTED },
    });

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    seed = await seedUniversity(prisma, tag);
    manager = await createUser(prisma, seed, tag, 'manager');
    student = await createUser(prisma, seed, tag, 'student');
    completedStudent = await createUser(prisma, seed, tag, 'completed');
    outsider = await createUser(prisma, seed, tag, 'outsider');
    clubId = await seedClub(prisma, seed, tag, manager.id);

    managerToken = await loginAs(app, manager);
    studentToken = await loginAs(app, student);
    outsiderToken = await loginAs(app, outsider);

    inProgress = await event({});
    await accept(inProgress.id, student.id);

    ended = await event({
      startAt: new Date(Date.now() - 3 * HOUR),
      endAt: new Date(Date.now() - HOUR),
    });
    await accept(ended.id, completedStudent.id);
  });

  afterAll(async () => {
    await cleanup(prisma, tag);
    await app.close();
  });

  it('creates NULL attendance for accepted students when listing an started event', async () => {
    const res = await request(http())
      .get(`/events/${inProgress.id}/attendance`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);

    expect(res.body).toHaveLength(1);
    expect(res.body[0].status).toBeNull();
    expect(res.body[0].application.user.id).toBe(student.id);
    attendanceOfStudent = res.body[0].id;
  });

  it('restricts attendance listing and QR issuance to club managers', async () => {
    await request(http())
      .get(`/events/${inProgress.id}/attendance`)
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(403);
    await request(http())
      .get(`/events/${inProgress.id}/attendance-qr`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(403);
  });

  it('issues a QR token to the manager while the event is in progress', async () => {
    const res = await request(http())
      .get(`/events/${inProgress.id}/attendance-qr`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    expect(res.body.token.split('.')).toHaveLength(3);
    expect(new Date(res.body.expiresAt).getTime()).toBeGreaterThan(Date.now());
  });

  it('rejects a malformed or forged QR token', async () => {
    await request(http())
      .post('/attendance/scan')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ token: 'not-a-token' })
      .expect(400);

    const { token } = (
      await request(http())
        .get(`/events/${inProgress.id}/attendance-qr`)
        .set('Authorization', `Bearer ${managerToken}`)
    ).body;
    const forged = token.slice(0, -2) + (token.endsWith('AA') ? 'BB' : 'AA');
    await request(http())
      .post('/attendance/scan')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ token: forged })
      .expect(400);
  });

  it('refuses a scan from a student who is not accepted for the event', async () => {
    const { token } = (
      await request(http())
        .get(`/events/${inProgress.id}/attendance-qr`)
        .set('Authorization', `Bearer ${managerToken}`)
    ).body;
    await request(http())
      .post('/attendance/scan')
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ token })
      .expect(403);
  });

  it('records ATTENDED on a valid scan and is idempotent on repeat', async () => {
    const { token } = (
      await request(http())
        .get(`/events/${inProgress.id}/attendance-qr`)
        .set('Authorization', `Bearer ${managerToken}`)
    ).body;

    const first = await request(http())
      .post('/attendance/scan')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ token })
      .expect(201);
    expect(first.body.status).toBe(AttendanceStatus.ATTENDED);
    expect(first.body.alreadyRecorded).toBe(false);

    const again = await request(http())
      .post('/attendance/scan')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ token })
      .expect(201);
    expect(again.body.alreadyRecorded).toBe(true);
  });

  it('lets a manager correct ATTENDED → NOT_ATTENDED → ATTENDED', async () => {
    await request(http())
      .patch(`/attendance/${attendanceOfStudent}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ status: 'NOT_ATTENDED' })
      .expect(200);

    const back = await request(http())
      .patch(`/attendance/${attendanceOfStudent}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ status: 'ATTENDED' })
      .expect(200);
    expect(back.body.status).toBe(AttendanceStatus.ATTENDED);
  });

  it('the lifecycle job completes ended events and marks unrecorded attendance NOT_ATTENDED', async () => {
    const lifecycle = app.get(EventLifecycleService);
    await lifecycle.tick();

    const done = await prisma.event.findUnique({ where: { id: ended.id } });
    expect(done?.status).toBe(EventStatus.COMPLETED);

    const record = await prisma.attendance.findFirst({
      where: { application: { eventId: ended.id } },
    });
    expect(record?.status).toBe(AttendanceStatus.NOT_ATTENDED);

    // The event still in progress is untouched.
    const still = await prisma.event.findUnique({ where: { id: inProgress.id } });
    expect(still?.status).toBe(EventStatus.PUBLISHED);
  });

  it('no QR code for a completed event, and no NULL → NOT_ATTENDED by managers', async () => {
    await request(http())
      .get(`/events/${ended.id}/attendance-qr`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(409);

    // A fresh NULL record on an in-progress event cannot be marked NOT_ATTENDED by hand.
    const other = await createUser(prisma, seed, tag, 'nullcase');
    await accept(inProgress.id, other.id);
    const list = await request(http())
      .get(`/events/${inProgress.id}/attendance`)
      .set('Authorization', `Bearer ${managerToken}`)
      .expect(200);
    const nullRecord = list.body.find(
      (r: { application: { user: { id: string } } }) => r.application.user.id === other.id,
    );
    expect(nullRecord.status).toBeNull();

    await request(http())
      .patch(`/attendance/${nullRecord.id}`)
      .set('Authorization', `Bearer ${managerToken}`)
      .send({ status: 'NOT_ATTENDED' })
      .expect(409);
  });

  it('refuses scans once the event is cancelled', async () => {
    const { token } = (
      await request(http())
        .get(`/events/${inProgress.id}/attendance-qr`)
        .set('Authorization', `Bearer ${managerToken}`)
    ).body;

    await prisma.event.update({
      where: { id: inProgress.id },
      data: { status: EventStatus.CANCELLED },
    });

    await request(http())
      .post('/attendance/scan')
      .set('Authorization', `Bearer ${studentToken}`)
      .send({ token })
      .expect(409);
  });
});
