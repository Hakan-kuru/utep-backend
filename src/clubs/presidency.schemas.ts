import { createZodDto } from 'nestjs-zod';
import { z } from 'zod';

const createPresidencyTransferSchema = z.object({
  candidateId: z.uuid(),
});

export class CreatePresidencyTransferDto extends createZodDto(createPresidencyTransferSchema) {}
