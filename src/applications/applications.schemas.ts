import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const rejectSchema = z.object({
  reason: z.string().trim().min(1).max(500).optional(),
});

export class RejectApplicationDto extends createZodDto(rejectSchema) {}
