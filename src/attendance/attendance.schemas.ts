import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const scanSchema = z.object({
  token: z.string().min(1).max(500),
});

const updateAttendanceSchema = z.object({
  // NULL is set by the system only, so managers pick one of the two outcomes.
  status: z.enum(['ATTENDED', 'NOT_ATTENDED']),
});

export class ScanDto extends createZodDto(scanSchema) {}
export class UpdateAttendanceDto extends createZodDto(updateAttendanceSchema) {}
