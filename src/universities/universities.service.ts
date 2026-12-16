import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class UniversitiesService {
  constructor(private readonly prisma: PrismaService) {}

  findAll() {
    return this.prisma.university.findMany({
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    });
  }

  // Returns the university with its faculties and departments, for the
  // registration form's university / faculty / department pickers.
  async findTree(id: string) {
    const university = await this.prisma.university.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        faculties: {
          orderBy: { name: 'asc' },
          select: {
            id: true,
            name: true,
            departments: {
              orderBy: { name: 'asc' },
              select: { id: true, name: true },
            },
          },
        },
      },
    });
    if (!university) {
      throw new NotFoundException('University not found');
    }
    return university;
  }
}
