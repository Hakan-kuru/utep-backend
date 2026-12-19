import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { ClubMemberRole, EventStatus, EventType, SystemRole } from '../generated/prisma/client';
import { cleanup, createUser, DAY, HOUR, loginAs, Seed, seedClub, seedUniversity, TestUser } from './helpers';

describe('Club info and admin interventions (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = `e2e-clubadmin-${Date.now()}`;
  const http = () => app.getHttpServer();

  let seed: Seed;
  let president: TestUser;
  let vice: TestUser;
  let member: TestUser;
  let admin: TestUser;
  let presidentToken: string;
  let memberToken: string;
  let adminToken: string;
  let clubId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    seed = await seedUniversity(prisma, tag);
    president = await createUser(prisma, seed, tag, 'president');
    vice = await createUser(prisma, seed, tag, 'vice');
    member = await createUser(prisma, seed, tag, 'member');
    admin = await createUser(prisma, seed, tag, 'admin', SystemRole.ADMIN);

    presidentToken = await loginAs(app, president);
    memberToken = await loginAs(app, member);
    adminToken = await loginAs(app, admin);

    clubId = await seedClub(prisma, seed, tag, president.id);
    await prisma.clubMember.create({ data: { userId: vice.id, clubId, role: ClubMemberRole.VICE_PRESIDENT } });
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { actorId: admin.id } });
    await cleanup(prisma, tag);
    await app.close();
  });

  it('lets the president edit club info, but refuses ordinary members', async () => {
    await request(http())
      .patch(`/clubs/${clubId}`)
      .set('Authorization', `Bearer ${memberToken}`)
      .send({ description: 'nope' })
      .expect(403);

    const res = await request(http())
      .patch(`/clubs/${clubId}`)
      .set('Authorization', `Bearer ${presidentToken}`)
      .send({ description: 'Yeni açıklama' })
      .expect(200);
    expect(res.body.description).toBe('Yeni açıklama');
  });

  it('lets a global admin cancel any published event and records it in the audit log', async () => {
    const event = await prisma.event.create({
      data: {
        clubId,
        createdById: president.id,
        name: `${tag} Event`,
        eventType: EventType.PHYSICAL,
        location: 'Hall',
        startAt: new Date(Date.now() + 3 * DAY),
        endAt: new Date(Date.now() + 3 * DAY + HOUR),
        applicationStartAt: new Date(Date.now() - HOUR),
        applicationEndAt: new Date(Date.now() + DAY),
        applicationType: 'PUBLIC',
        status: EventStatus.PUBLISHED,
      },
    });

    await request(http())
      .post(`/admin/events/${event.id}/cancel`)
      .set('Authorization', `Bearer ${presidentToken}`)
      .expect(403);

    const res = await request(http())
      .post(`/admin/events/${event.id}/cancel`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(res.body.status).toBe('CANCELLED');

    const entry = await prisma.auditLog.findFirst({
      where: { action: 'EVENT_CANCELLED_BY_ADMIN', entityId: event.id },
    });
    expect(entry?.actorId).toBe(admin.id);
  });

  it('lets an admin assign and remove club roles, but never the presidency', async () => {
    await request(http())
      .post(`/admin/clubs/${clubId}/members`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ userId: member.id, role: 'MANAGER' })
      .expect(201);
    const active = await prisma.clubMember.findFirst({
      where: { clubId, userId: member.id, leftAt: null },
    });
    expect(active?.role).toBe(ClubMemberRole.MANAGER);

    await request(http())
      .delete(`/admin/clubs/${clubId}/members/${member.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(204);
    const gone = await prisma.clubMember.findFirst({
      where: { clubId, userId: member.id, leftAt: null },
    });
    expect(gone).toBeNull();

    await request(http())
      .delete(`/admin/clubs/${clubId}/members/${president.id}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(400);
  });
});
