import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Auth & Users (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  const tag = `e2e-${Date.now()}`;
  let universityId: string;
  let facultyId: string;
  let departmentId: string;
  const studentNumber = `S${Date.now()}`;
  const email = `${tag}@example.com`;
  const password = 'secret123';

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    const university = await prisma.university.create({
      data: { name: `${tag}-university` },
    });
    universityId = university.id;

    const faculty = await prisma.faculty.create({
      data: { name: `${tag}-faculty`, universityId },
    });
    facultyId = faculty.id;

    const department = await prisma.department.create({
      data: { name: `${tag}-department`, facultyId },
    });
    departmentId = department.id;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({ where: { universityId } });
    await prisma.department.deleteMany({ where: { id: departmentId } });
    await prisma.faculty.deleteMany({ where: { id: facultyId } });
    await prisma.university.deleteMany({ where: { id: universityId } });
    await app.close();
  });

  const registerBody = () => ({
    email,
    password,
    firstName: 'Ali',
    lastName: 'Veli',
    studentNumber,
    universityId,
    departmentId,
  });

  let accessToken: string;
  let refreshToken: string;

  it('registers a user and never returns the password hash', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/register')
      .send(registerBody())
      .expect(201);

    expect(res.body.accessToken).toEqual(expect.any(String));
    expect(res.body.refreshToken).toEqual(expect.any(String));
    expect(res.body.user.email).toBe(email);
    expect(res.body.user).not.toHaveProperty('passwordHash');
  });

  it('rejects a duplicate registration with 409', async () => {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send(registerBody())
      .expect(409);
  });

  it('rejects a weak password with 400', async () => {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ ...registerBody(), email: `weak-${email}`, password: 'abcdefgh' })
      .expect(400);
  });

  it('rejects a department that does not belong to the university', async () => {
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({
        ...registerBody(),
        email: `other-${email}`,
        universityId: '00000000-0000-4000-8000-000000000000',
      })
      .expect(400);
  });

  it('logs in with university + student number + password', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ universityId, studentNumber, password })
      .expect(200);

    accessToken = res.body.accessToken;
    refreshToken = res.body.refreshToken;
    expect(accessToken).toEqual(expect.any(String));
  });

  it('rejects a wrong password with 401', async () => {
    await request(app.getHttpServer())
      .post('/auth/login')
      .send({ universityId, studentNumber, password: 'wrong12345' })
      .expect(401);
  });

  it('returns 401 for /users/me without a token', async () => {
    await request(app.getHttpServer()).get('/users/me').expect(401);
  });

  it('returns the current user for /users/me with a valid token', async () => {
    const res = await request(app.getHttpServer())
      .get('/users/me')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(res.body.email).toBe(email);
    expect(res.body).not.toHaveProperty('passwordHash');
  });

  it('rotates the refresh token and rejects the old one', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken })
      .expect(200);

    const oldToken = refreshToken;
    refreshToken = res.body.refreshToken;
    expect(refreshToken).not.toBe(oldToken);

    // Reusing the rotated token is treated as a leak and revokes all sessions.
    await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken: oldToken })
      .expect(401);

    await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken })
      .expect(401);
  });

  it('logs in again after reuse revoked the sessions', async () => {
    const res = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ universityId, studentNumber, password })
      .expect(200);

    refreshToken = res.body.refreshToken;
  });

  it('revokes the refresh token on logout', async () => {
    await request(app.getHttpServer())
      .post('/auth/logout')
      .send({ refreshToken })
      .expect(204);

    await request(app.getHttpServer())
      .post('/auth/refresh')
      .send({ refreshToken })
      .expect(401);
  });
});
