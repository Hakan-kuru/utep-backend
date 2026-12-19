import type { INestApplication } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import request from 'supertest';
import { App } from 'supertest/types';
import {
  ClubMemberRole,
  ClubStatus,
  SystemRole,
} from '../generated/prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';

export const PASSWORD = 'secret123';
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export interface Seed {
  universityId: string;
  departmentId: string;
}

export interface TestUser {
  id: string;
  studentNumber: string;
  universityId: string;
}

// Everything a test file creates lives under one university whose name starts with `tag`.
export async function seedUniversity(prisma: PrismaService, tag: string): Promise<Seed> {
  const university = await prisma.university.create({ data: { name: `${tag}-uni` } });
  const faculty = await prisma.faculty.create({
    data: { name: `${tag}-fac`, universityId: university.id },
  });
  const department = await prisma.department.create({
    data: { name: `${tag}-dep`, facultyId: faculty.id },
  });
  return { universityId: university.id, departmentId: department.id };
}

export async function createUser(
  prisma: PrismaService,
  seed: Seed,
  tag: string,
  key: string,
  systemRole: SystemRole = SystemRole.USER,
): Promise<TestUser> {
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const studentNumber = `${tag}-${key}`;
  const user = await prisma.user.create({
    data: {
      email: `${tag}-${key}@example.com`,
      passwordHash,
      firstName: key,
      lastName: 'Test',
      studentNumber,
      universityId: seed.universityId,
      departmentId: seed.departmentId,
      systemRole,
    },
  });
  return { id: user.id, studentNumber, universityId: seed.universityId };
}

export async function loginAs(app: INestApplication<App>, user: TestUser): Promise<string> {
  const res = await request(app.getHttpServer())
    .post('/auth/login')
    .send({
      universityId: user.universityId,
      studentNumber: user.studentNumber,
      password: PASSWORD,
    })
    .expect(200);
  return res.body.accessToken as string;
}

export async function seedClub(
  prisma: PrismaService,
  seed: Seed,
  tag: string,
  representativeId: string,
  status: ClubStatus = ClubStatus.APPROVED,
): Promise<string> {
  const club = await prisma.club.create({
    data: {
      name: `${tag}-club`,
      universityId: seed.universityId,
      representativeId,
      status,
    },
  });
  if (status === ClubStatus.APPROVED) {
    await prisma.clubMember.create({
      data: { userId: representativeId, clubId: club.id, role: ClubMemberRole.PRESIDENT },
    });
  }
  return club.id;
}

export async function cleanup(prisma: PrismaService, tag: string): Promise<void> {
  const inUniversity = { university: { name: { startsWith: tag } } };
  const inClubUniversity = { club: inClubFilter(tag) };
  await prisma.attendance.deleteMany({
    where: { application: { event: { club: inClubFilter(tag) } } },
  });
  await prisma.application.deleteMany({
    where: { event: { club: inClubFilter(tag) } },
  });
  await prisma.event.deleteMany({ where: { club: inClubFilter(tag) } });
  await prisma.follow.deleteMany({ where: inClubUniversity });
  // Transfer requests reference both the club and users, so they go first.
  await prisma.presidencyTransfer.deleteMany({ where: { club: inClubFilter(tag) } });
  await prisma.clubMember.deleteMany({ where: inClubUniversity });
  await prisma.club.deleteMany({ where: inUniversity });
  await prisma.user.deleteMany({ where: inUniversity });
  await prisma.department.deleteMany({
    where: { faculty: { university: { name: { startsWith: tag } } } },
  });
  await prisma.faculty.deleteMany({ where: inUniversity });
  await prisma.university.deleteMany({ where: { name: { startsWith: tag } } });
}

function inClubFilter(tag: string) {
  return { university: { name: { startsWith: tag } } };
}
