import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { ClubMemberRole, SystemRole } from '../generated/prisma/client';
import { cleanup, createUser, loginAs, Seed, seedClub, seedUniversity, TestUser } from './helpers';

describe('Presidency transfer (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = `e2e-presidency-${Date.now()}`;
  const http = () => app.getHttpServer();

  let seed: Seed;
  let president: TestUser;
  let vice: TestUser;
  let outsider: TestUser;
  let admin: TestUser;
  let presidentToken: string;
  let viceToken: string;
  let outsiderToken: string;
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
    outsider = await createUser(prisma, seed, tag, 'outsider');
    admin = await createUser(prisma, seed, tag, 'admin', SystemRole.ADMIN);

    presidentToken = await loginAs(app, president);
    viceToken = await loginAs(app, vice);
    outsiderToken = await loginAs(app, outsider);
    adminToken = await loginAs(app, admin);

    clubId = await seedClub(prisma, seed, tag, president.id);
    await prisma.clubMember.create({
      data: { userId: vice.id, clubId, role: ClubMemberRole.VICE_PRESIDENT },
    });
  });

  afterAll(async () => {
    await cleanup(prisma, tag);
    await app.close();
  });

  it('refuses a candidate who is not an active member', async () => {
    await request(http())
      .post(`/clubs/${clubId}/presidency-transfers`)
      .set('Authorization', `Bearer ${presidentToken}`)
      .send({ candidateId: outsider.id })
      .expect(400);
  });

  it('refuses requests from ordinary users', async () => {
    await request(http())
      .post(`/clubs/${clubId}/presidency-transfers`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .send({ candidateId: vice.id })
      .expect(403);
  });

  it('creates one pending request and refuses a second while it is open', async () => {
    const res = await request(http())
      .post(`/clubs/${clubId}/presidency-transfers`)
      .set('Authorization', `Bearer ${presidentToken}`)
      .send({ candidateId: vice.id })
      .expect(201);
    expect(res.body.status).toBe('PENDING');

    await request(http())
      .post(`/clubs/${clubId}/presidency-transfers`)
      .set('Authorization', `Bearer ${presidentToken}`)
      .send({ candidateId: vice.id })
      .expect(409);
  });

  it('lets only an admin approve, and approval swaps the roles with history kept', async () => {
    const pending = await prisma.presidencyTransfer.findFirst({
      where: { clubId, status: 'PENDING' },
    });
    expect(pending).not.toBeNull();

    await request(http())
      .post(`/admin/presidency-transfers/${pending?.id}/approve`)
      .set('Authorization', `Bearer ${presidentToken}`)
      .expect(403);

    await request(http())
      .post(`/admin/presidency-transfers/${pending?.id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);

    const active = await prisma.clubMember.findMany({ where: { clubId, leftAt: null } });
    const roleOf = (userId: string) => active.find((m) => m.userId === userId)?.role;
    expect(roleOf(vice.id)).toBe(ClubMemberRole.PRESIDENT);
    expect(roleOf(president.id)).toBe(ClubMemberRole.MANAGER);

    const closed = await prisma.clubMember.count({
      where: { clubId, userId: president.id, role: ClubMemberRole.PRESIDENT, leftAt: { not: null } },
    });
    expect(closed).toBe(1);

    await request(http())
      .post(`/admin/presidency-transfers/${pending?.id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(409);
  });

  it('lets the new president cancel a pending request, and the admin reject another', async () => {
    const cancelled = await request(http())
      .post(`/clubs/${clubId}/presidency-transfers`)
      .set('Authorization', `Bearer ${viceToken}`)
      .send({ candidateId: president.id })
      .expect(201);
    await request(http())
      .post(`/presidency-transfers/${cancelled.body.id}/cancel`)
      .set('Authorization', `Bearer ${outsiderToken}`)
      .expect(403);
    await request(http())
      .post(`/presidency-transfers/${cancelled.body.id}/cancel`)
      .set('Authorization', `Bearer ${viceToken}`)
      .expect(200);

    const rejected = await request(http())
      .post(`/clubs/${clubId}/presidency-transfers`)
      .set('Authorization', `Bearer ${viceToken}`)
      .send({ candidateId: president.id })
      .expect(201);
    const pending = await request(http())
      .get('/admin/presidency-transfers')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(pending.body.some((t: { id: string }) => t.id === rejected.body.id)).toBe(true);

    await request(http())
      .post(`/admin/presidency-transfers/${rejected.body.id}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
  });
});
