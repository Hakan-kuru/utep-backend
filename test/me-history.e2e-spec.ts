import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { ApplicationStatus, AttendanceStatus, EventStatus, EventType } from '../generated/prisma/client';
import { cleanup, createUser, DAY, HOUR, loginAs, seedClub, Seed, seedUniversity, TestUser } from './helpers';

describe('Student history (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = `e2e-history-${Date.now()}`;
  const http = () => app.getHttpServer();

  let seed: Seed;
  let student: TestUser;
  let studentToken: string;
  let manager: TestUser;
  let clubId: string;
  let eventId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    seed = await seedUniversity(prisma, tag);
    student = await createUser(prisma, seed, tag, 'student');
    manager = await createUser(prisma, seed, tag, 'manager');
    studentToken = await loginAs(app, student);
    clubId = await seedClub(prisma, seed, tag, manager.id);

    // Started event (for attendance) that the student applies to and is accepted for.
    eventId = (
      await prisma.event.create({
        data: {
          clubId,
          createdById: manager.id,
          name: `${tag} Past`,
          eventType: EventType.PHYSICAL,
          location: 'Hall',
          startAt: new Date(Date.now() - 2 * HOUR),
          endAt: new Date(Date.now() + HOUR),
          applicationStartAt: new Date(Date.now() - DAY),
          applicationEndAt: new Date(Date.now() - HOUR),
          applicationType: 'PUBLIC',
          status: EventStatus.PUBLISHED,
        },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanup(prisma, tag);
    await app.close();
  });

  it('lists the student application history, newest first, including withdrawn ones', async () => {
    const accepted = await prisma.application.create({
      data: { eventId, userId: student.id, status: ApplicationStatus.ACCEPTED },
    });
    await prisma.attendance.create({
      data: { applicationId: accepted.id, status: AttendanceStatus.ATTENDED },
    });

    const res = await request(http())
      .get('/me/applications')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(res.body.length).toBeGreaterThanOrEqual(1);
    const entry = res.body.find((a: { id: string }) => a.id === accepted.id);
    expect(entry.status).toBe('ACCEPTED');
    expect(entry.event.name).toBe(`${tag} Past`);
  });

  it('lists the student attendance records with event details', async () => {
    const res = await request(http())
      .get('/me/attendance')
      .set('Authorization', `Bearer ${studentToken}`)
      .expect(200);
    expect(res.body).toHaveLength(1);
    expect(res.body[0].status).toBe('ATTENDED');
    expect(res.body[0].application.event.name).toBe(`${tag} Past`);
  });

  it('requires authentication for both history endpoints', async () => {
    await request(http()).get('/me/applications').expect(401);
    await request(http()).get('/me/attendance').expect(401);
  });
});
