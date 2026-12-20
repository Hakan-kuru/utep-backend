import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';
import { ClubStatus, SystemRole } from '../generated/prisma/client';
import { cleanup, createUser, loginAs, Seed, seedClub, seedUniversity, TestUser } from './helpers';

describe('Clubs (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const tag = `e2e-clubs-${Date.now()}`;
  const http = () => app.getHttpServer();

  let seed: Seed;
  let applicant: TestUser;
  let other: TestUser;
  let newcomer: TestUser;
  let admin: TestUser;
  let applicantToken: string;
  let otherToken: string;
  let newcomerToken: string;
  let adminToken: string;
  let clubId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    seed = await seedUniversity(prisma, tag);
    applicant = await createUser(prisma, seed, tag, 'applicant');
    other = await createUser(prisma, seed, tag, 'other');
    newcomer = await createUser(prisma, seed, tag, 'newcomer');
    admin = await createUser(prisma, seed, tag, 'admin', SystemRole.ADMIN);

    applicantToken = await loginAs(app, applicant);
    otherToken = await loginAs(app, other);
    newcomerToken = await loginAs(app, newcomer);
    adminToken = await loginAs(app, admin);
  });

  afterAll(async () => {
    await cleanup(prisma, tag);
    await app.close();
  });

  it('requires authentication to apply for a club', async () => {
    await request(http()).post('/clubs').send({ name: 'Anon Club' }).expect(401);
  });

  it('creates a club application in PENDING with the applicant as representative', async () => {
    const res = await request(http())
      .post('/clubs')
      .set('Authorization', `Bearer ${applicantToken}`)
      .send({ name: `${tag} Robotics` })
      .expect(201);

    clubId = res.body.id;
    expect(res.body.status).toBe(ClubStatus.PENDING);
    expect(res.body.representativeId).toBe(applicant.id);
  });

  it('hides pending clubs from the public list and from anonymous detail', async () => {
    const list = await request(http()).get('/clubs').expect(200);
    expect(list.body.map((c: { id: string }) => c.id)).not.toContain(clubId);
    await request(http()).get(`/clubs/${clubId}`).expect(404);
  });

  it('lets the representative see their own pending club', async () => {
    await request(http())
      .get(`/clubs/${clubId}`)
      .set('Authorization', `Bearer ${applicantToken}`)
      .expect(200);
  });

  it('rejects approval by a non-admin', async () => {
    await request(http())
      .post(`/admin/clubs/${clubId}/approve`)
      .set('Authorization', `Bearer ${applicantToken}`)
      .expect(403);
  });

  it('approves the club and makes the representative PRESIDENT', async () => {
    const res = await request(http())
      .post(`/admin/clubs/${clubId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);
    expect(res.body.status).toBe(ClubStatus.APPROVED);

    const list = await request(http()).get('/clubs').expect(200);
    expect(list.body.map((c: { id: string }) => c.id)).toContain(clubId);

    // The new president can manage members (proves the PRESIDENT membership).
    await request(http())
      .post(`/clubs/${clubId}/members`)
      .set('Authorization', `Bearer ${applicantToken}`)
      .send({ userId: other.id, role: 'MANAGER' })
      .expect(201);
  });

  it('rejects an approve on a club that is not PENDING or SUSPENDED', async () => {
    await request(http())
      .post(`/admin/clubs/${clubId}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(409);
  });

  it('follows and unfollows a club idempotently', async () => {
    await request(http())
      .post(`/clubs/${clubId}/follow`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(204);
    await request(http())
      .post(`/clubs/${clubId}/follow`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(204);

    const follows = await request(http())
      .get('/me/follows')
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);
    expect(follows.body.map((c: { id: string }) => c.id)).toEqual([clubId]);

    await request(http())
      .delete(`/clubs/${clubId}/follow`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(204);
    const after = await request(http())
      .get('/me/follows')
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);
    expect(after.body).toEqual([]);
  });

  it('lets a manager (not a president) add no one', async () => {
    await request(http())
      .post(`/clubs/${clubId}/members`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ userId: newcomer.id, role: 'MANAGER' })
      .expect(403);
  });

  it('only the president can assign a vice president', async () => {
    await request(http())
      .post(`/clubs/${clubId}/members`)
      .set('Authorization', `Bearer ${applicantToken}`)
      .send({ userId: other.id, role: 'VICE_PRESIDENT' })
      .expect(201);

    await request(http())
      .post(`/clubs/${clubId}/members`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ userId: newcomer.id, role: 'VICE_PRESIDENT' })
      .expect(403);
  });

  it('lets a vice president add a manager and remove them again', async () => {
    await request(http())
      .post(`/clubs/${clubId}/members`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ userId: newcomer.id, role: 'MANAGER' })
      .expect(201);

    await request(http())
      .delete(`/clubs/${clubId}/members/${newcomer.id}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(204);
  });

  it('never removes the president', async () => {
    await request(http())
      .delete(`/clubs/${clubId}/members/${applicant.id}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(400);
  });

  it('suspends an approved club and allows re-approval', async () => {
    await request(http())
      .post(`/admin/clubs/${clubId}/suspend`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    await request(http())
      .get('/clubs')
      .expect(200)
      .expect((res) => {
        expect(res.body.map((c: { id: string }) => c.id)).not.toContain(clubId);
      });

    await request(http())
      .post(`/admin/clubs/${clubId}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);
  });

  it('rejects a pending club and then refuses to approve it', async () => {
    const pending = await request(http())
      .post('/clubs')
      .set('Authorization', `Bearer ${newcomerToken}`)
      .send({ name: `${tag} Chess` })
      .expect(201);

    await request(http())
      .post(`/admin/clubs/${pending.body.id}/reject`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(201);
    await request(http())
      .post(`/admin/clubs/${pending.body.id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(409);
  });

  it('lets a member leave a club, but not the president', async () => {
    const leaveClubId = await seedClub(prisma, seed, `${tag}-leave`, other.id);
    await request(http())
      .post(`/clubs/${leaveClubId}/members`)
      .set('Authorization', `Bearer ${otherToken}`)
      .send({ userId: newcomer.id, role: 'MANAGER' })
      .expect(201);

    await request(http())
      .delete(`/clubs/${leaveClubId}/membership`)
      .set('Authorization', `Bearer ${newcomerToken}`)
      .expect(204);

    const mine = await request(http())
      .get('/me/managed-clubs')
      .set('Authorization', `Bearer ${newcomerToken}`)
      .expect(200);
    expect(mine.body.find((c: { id: string }) => c.id === leaveClubId)).toBeUndefined();

    await request(http())
      .delete(`/clubs/${leaveClubId}/membership`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(409);
  });

  it('lists approved clubs the user manages, with their role', async () => {
    const managedId = await seedClub(prisma, seed, `${tag}-managed`, other.id);

    const res = await request(http())
      .get('/me/managed-clubs')
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);
    const entry = res.body.find((c: { id: string }) => c.id === managedId);
    expect(entry).toBeDefined();
    expect(entry.role).toBe('PRESIDENT');

    const applicantRes = await request(http())
      .get('/me/managed-clubs')
      .set('Authorization', `Bearer ${applicantToken}`)
      .expect(200);
    expect(applicantRes.body.find((c: { id: string }) => c.id === managedId)).toBeUndefined();
  });

  it("returns the viewer's role on club detail and representative names on the admin list", async () => {
    const detailId = await seedClub(prisma, seed, `${tag}-detail`, other.id);

    const president = await request(http())
      .get(`/clubs/${detailId}`)
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);
    expect(president.body.myRole).toBe('PRESIDENT');

    // The admin is not a member of this club.
    const outsider = await request(http())
      .get(`/clubs/${detailId}`)
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(outsider.body.myRole).toBeNull();

    const anonymous = await request(http()).get(`/clubs/${detailId}`).expect(200);
    expect(anonymous.body.myRole).toBeNull();

    const adminList = await request(http())
      .get('/admin/clubs')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    const row = adminList.body.find((c: { id: string }) => c.id === detailId);
    // createUser stores the key ("other") as first name and "Test" as last name.
    expect(row.representative).toEqual({ id: other.id, firstName: 'other', lastName: 'Test' });
  });
});
