import { applyDecorators } from '@nestjs/common';
import { ApiBody, ApiQuery } from '@nestjs/swagger';
import { z } from 'zod';

// Swagger cannot read the schema of nestjs-zod DTOs on its own (nestjs-zod's
// OpenAPI factory does not match @nestjs/swagger 11), so the request schema is
// generated here from the same Zod schema that validates the request.
interface ZodDtoLike {
  schema: z.ZodType;
}

function toInputJsonSchema(dto: ZodDtoLike): Record<string, unknown> {
  const { $schema: _ignored, ...json } = z.toJSONSchema(dto.schema, {
    io: 'input',
    unrepresentable: 'any',
  }) as Record<string, unknown>;
  return json;
}

export function ApiZodBody(dto: ZodDtoLike) {
  return ApiBody({ schema: toInputJsonSchema(dto) as never });
}

export function ApiZodQuery(dto: ZodDtoLike) {
  const json = toInputJsonSchema(dto) as {
    properties?: Record<string, unknown>;
    required?: string[];
  };
  const required = new Set(json.required ?? []);
  return applyDecorators(
    ...Object.entries(json.properties ?? {}).map(([name, schema]) =>
      ApiQuery({ name, required: required.has(name), schema: schema as never }),
    ),
  );
}
