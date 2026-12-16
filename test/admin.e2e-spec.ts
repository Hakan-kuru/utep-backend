import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as bcrypt from 'bcryptjs';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Admin & Universities (e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;

  const tag = `e2e-admin-${Date.now()}`;
  const password = 'secret123';
  const adminEmail = `${tag}-admin@example.com`;
  const userEmail = `${tag}-user@example.com`;
  let adminToken: string;
  let userToken: string;
  let seedUniversityId: string;
  let seedDepartmentId: string;
  let createdUniversityId: string;
  let createdFacultyId: string;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);

    // Seed a university/faculty/department and two users directly in the DB.
    const university = await prisma.university.create({
      data: { name: `${tag}-seed-university` },
    });
    seedUniversityId = university.id;
    const faculty = await prisma.faculty.create({
      data: { name: `${tag}-seed-faculty`, universityId: seedUniversityId },
    });
    const department = await prisma.department.create({
      data: { name: `${tag}-seed-department`, facultyId: faculty.id },
    });
    seedDepartmentId = department.id;

    const passwordHash = await bcrypt.hash(password, 4);
    await prisma.user.create({
      data: {
        email: adminEmail,
        passwordHash,
        firstName: 'Admin',
        lastName: 'Test',
        studentNumber: `${tag}-a`,
        universityId: seedUniversityId,
        departmentId: seedDepartmentId,
        systemRole: 'ADMIN',
      },
    });
    await prisma.user.create({
      data: {
        email: userEmail,
        passwordHash,
        firstName: 'User',
        lastName: 'Test',
        studentNumber: `${tag}-u`,
        universityId: seedUniversityId,
        departmentId: seedDepartmentId,
      },
    });

    const adminLogin = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ universityId: seedUniversityId, studentNumber: `${tag}-a`, password })
      .expect(200);
    adminToken = adminLogin.body.accessToken;

    const userLogin = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ universityId: seedUniversityId, studentNumber: `${tag}-u`, password })
      .expect(200);
    userToken = userLogin.body.accessToken;
  });

  afterAll(async () => {
    await prisma.user.deleteMany({
      where: { email: { startsWith: tag } },
    });
    await prisma.department.deleteMany({
      where: { faculty: { university: { name: { startsWith: tag } } } },
    });
    await prisma.faculty.deleteMany({
      where: { university: { name: { startsWith: tag } } },
    });
    await prisma.university.deleteMany({
      where: { name: { startsWith: tag } },
    });
    await app.close();
  });

  const http = () => app.getHttpServer();

  it('rejects admin endpoints without a token (401)', async () => {
    await request(http())
      .post('/admin/universities')
      .send({ name: `${tag}-x` })
      .expect(401);
  });

  it('rejects admin endpoints for a non-admin user (403)', async () => {
    await request(http())
      .post('/admin/universities')
      .set('Authorization', `Bearer ${userToken}`)
      .send({ name: `${tag}-x` })
      .expect(403);
  });

  it('admin creates a university', async () => {
    const res = await request(http())
      .post('/admin/universities')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `${tag}-new-university` })
      .expect(201);

    createdUniversityId = res.body.id;
    expect(res.body.name).toBe(`${tag}-new-university`);
  });

  it('rejects a duplicate university name (409)', async () => {
    await request(http())
      .post('/admin/universities')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `${tag}-new-university` })
      .expect(409);
  });

  it('admin creates a faculty under a university', async () => {
    const res = await request(http())
      .post(`/admin/universities/${createdUniversityId}/faculties`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `${tag}-faculty` })
      .expect(201);

    createdFacultyId = res.body.id;
  });

  it('returns 404 when the university for a faculty does not exist', async () => {
    await request(http())
      .post('/admin/universities/00000000-0000-4000-8000-000000000000/faculties')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `${tag}-faculty-x` })
      .expect(404);
  });

  it('admin creates a department under a faculty', async () => {
    await request(http())
      .post(`/admin/faculties/${createdFacultyId}/departments`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `${tag}-department` })
      .expect(201);
  });

  it('rejects an invalid UUID in the path (400)', async () => {
    await request(http())
      .post('/admin/faculties/not-a-uuid/departments')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ name: `${tag}-department-x` })
      .expect(400);
  });

  it('lists universities publicly without a token', async () => {
    const res = await request(http()).get('/universities').expect(200);
    const names = res.body.map((u: { name: string }) => u.name);
    expect(names).toContain(`${tag}-new-university`);
  });

  it('returns the university tree with faculties and departments', async () => {
    const res = await request(http())
      .get(`/universities/${createdUniversityId}`)
      .expect(200);

    expect(res.body.name).toBe(`${tag}-new-university`);
    expect(res.body.faculties).toHaveLength(1);
    expect(res.body.faculties[0].name).toBe(`${tag}-faculty`);
    expect(res.body.faculties[0].departments[0].name).toBe(`${tag}-department`);
  });

  it('returns 404 for an unknown university', async () => {
    await request(http())
      .get('/universities/00000000-0000-4000-8000-000000000000')
      .expect(404);
  });
});
