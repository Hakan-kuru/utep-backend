import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const eventType = z.enum(['PHYSICAL', 'ONLINE']);
const applicationType = z.enum(['PUBLIC', 'APPROVAL_REQUIRED']);

const createEventSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().trim().max(5000).optional(),
  image: z.url().optional(),
  eventType,
  location: z.string().trim().min(1).max(300).optional(),
  onlineLink: z.url().optional(),
  startAt: z.coerce.date(),
  endAt: z.coerce.date(),
  applicationStartAt: z.coerce.date(),
  applicationEndAt: z.coerce.date(),
  applicationType,
  // null or omitted means no capacity limit.
  capacity: z.number().int().positive().nullable().optional(),
});

// name and eventType are fixed once published; sending them is a validation error.
const updateEventSchema = z.object({
  name: z.never().optional(),
  eventType: z.never().optional(),
  description: z.string().trim().max(5000).optional(),
  image: z.url().optional(),
  location: z.string().trim().min(1).max(300).optional(),
  onlineLink: z.url().optional(),
  startAt: z.coerce.date().optional(),
  endAt: z.coerce.date().optional(),
  applicationStartAt: z.coerce.date().optional(),
  applicationEndAt: z.coerce.date().optional(),
  applicationType: applicationType.optional(),
  capacity: z.number().int().positive().nullable().optional(),
});

const listEventsQuerySchema = z.object({
  status: z.enum(['PUBLISHED', 'COMPLETED', 'CANCELLED']).optional(),
  clubId: z.uuid().optional(),
  upcoming: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

export class CreateEventDto extends createZodDto(createEventSchema) {}
export class UpdateEventDto extends createZodDto(updateEventSchema) {}
export class ListEventsQueryDto extends createZodDto(listEventsQuerySchema) {}
