import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from '../src/app.module';

describe('Login rate limiting (e2e)', () => {
  let app: INestApplication<App>;
  const http = () => app.getHttpServer();

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers 429 after 20 login attempts within a minute', async () => {
    const body = {
      universityId: '00000000-0000-4000-8000-000000000000',
      studentNumber: 'nobody',
      password: 'wrong-password-1',
    };
    for (let i = 0; i < 20; i++) {
      await request(http()).post('/auth/login').send(body).expect(401);
    }
    await request(http()).post('/auth/login').send(body).expect(429);
  }, 30_000); // each failed login runs a full-cost bcrypt compare
});
