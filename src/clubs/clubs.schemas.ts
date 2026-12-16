import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const createClubSchema = z.object({
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(2000).optional(),
  // Defaults to the applicant when omitted.
  representativeId: z.uuid().optional(),
});

const addMemberSchema = z.object({
  userId: z.uuid(),
  role: z.enum(['VICE_PRESIDENT', 'MANAGER']),
});

export class CreateClubDto extends createZodDto(createClubSchema) {}
export class AddMemberDto extends createZodDto(addMemberSchema) {}
