import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { UniversitiesService } from './universities.service';

// Public read-only endpoints; used by the registration form.
@ApiTags('universities')
@Controller('universities')
export class UniversitiesController {
  constructor(private readonly universities: UniversitiesService) {}

  @Get()
  findAll() {
    return this.universities.findAll();
  }

  @Get(':universityId')
  findTree(@Param('universityId', ParseUUIDPipe) universityId: string) {
    return this.universities.findTree(universityId);
  }
}
