import { ForbiddenException, Injectable } from '@nestjs/common';
import { ClubMemberRole } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export const MANAGER_ROLES: ClubMemberRole[] = [
  ClubMemberRole.PRESIDENT,
  ClubMemberRole.VICE_PRESIDENT,
  ClubMemberRole.MANAGER,
];

@Injectable()
export class ClubAccessService {
  constructor(private readonly prisma: PrismaService) {}

  // Current (not yet left) membership role of the user in the club, or null.
  async getActiveRole(userId: string, clubId: string): Promise<ClubMemberRole | null> {
    const membership = await this.prisma.clubMember.findFirst({
      where: { userId, clubId, leftAt: null },
      select: { role: true },
    });
    return membership?.role ?? null;
  }

  async assertManager(userId: string, clubId: string): Promise<void> {
    const role = await this.getActiveRole(userId, clubId);
    if (!role || !MANAGER_ROLES.includes(role)) {
      throw new ForbiddenException('You are not a manager of this club');
    }
  }
}
