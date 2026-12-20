import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ClubMemberRole, PresidencyTransferStatus } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { ClubAccessService } from './club-access.service';

// Presidency transfer (requirements §7). A president or vice president requests
// it for an active member; a global admin approves or rejects it.
@Injectable()
export class PresidencyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: ClubAccessService,
  ) {}

  async request(actorId: string, clubId: string, candidateId: string) {
    const actorRole = await this.access.getActiveRole(actorId, clubId);
    if (actorRole !== ClubMemberRole.PRESIDENT && actorRole !== ClubMemberRole.VICE_PRESIDENT) {
      throw new ForbiddenException('Only the president or a vice president can request a transfer');
    }
    if (candidateId === actorId) {
      throw new BadRequestException('The candidate must be another member');
    }
    const candidateRole = await this.access.getActiveRole(candidateId, clubId);
    if (!candidateRole) {
      throw new BadRequestException('The candidate must be an active member of the club');
    }
    if (candidateRole === ClubMemberRole.PRESIDENT) {
      throw new BadRequestException('The candidate is already the president');
    }

    try {
      return await this.prisma.presidencyTransfer.create({
        data: { clubId, requestedById: actorId, candidateId },
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictException('A transfer request is already pending for this club');
      }
      throw error;
    }
  }

  async listForClub(actorId: string, clubId: string) {
    await this.access.assertManager(actorId, clubId);
    return this.prisma.presidencyTransfer.findMany({
      where: { clubId },
      orderBy: { createdAt: 'desc' },
    });
  }

  // The requester or the current president may withdraw a pending request.
  async cancel(actorId: string, transferId: string) {
    const transfer = await this.findOrFail(transferId);
    this.assertPending(transfer.status);

    if (actorId !== transfer.requestedById) {
      const role = await this.access.getActiveRole(actorId, transfer.clubId);
      if (role !== ClubMemberRole.PRESIDENT) {
        throw new ForbiddenException('Only the requester or the president can cancel');
      }
    }
    return this.prisma.presidencyTransfer.update({
      where: { id: transferId },
      data: { status: PresidencyTransferStatus.CANCELLED, decidedAt: new Date(), decidedById: actorId },
    });
  }

  async reject(adminId: string, transferId: string) {
    const transfer = await this.findOrFail(transferId);
    this.assertPending(transfer.status);
    return this.prisma.presidencyTransfer.update({
      where: { id: transferId },
      data: { status: PresidencyTransferStatus.REJECTED, decidedAt: new Date(), decidedById: adminId },
    });
  }

  // Approval closes the old president's and the candidate's current records and
  // opens new ones: the old president becomes MANAGER, the candidate PRESIDENT.
  // The club row is locked so membership changes cannot interleave with it.
  approve(adminId: string, transferId: string) {
    return this.prisma.$transaction(async (tx) => {
      const transfer = await tx.presidencyTransfer.findUnique({ where: { id: transferId } });
      if (!transfer) {
        throw new NotFoundException('Transfer request not found');
      }
      this.assertPending(transfer.status);

      await tx.$queryRaw`SELECT id FROM "Club" WHERE id = ${transfer.clubId} FOR UPDATE`;

      const president = await tx.clubMember.findFirst({
        where: { clubId: transfer.clubId, role: ClubMemberRole.PRESIDENT, leftAt: null },
      });
      if (!president) {
        throw new ConflictException('The club has no active president');
      }
      if (president.userId === transfer.candidateId) {
        throw new ConflictException('The candidate is already the president');
      }
      const candidate = await tx.clubMember.findFirst({
        where: { clubId: transfer.clubId, userId: transfer.candidateId, leftAt: null },
      });
      if (!candidate) {
        throw new ConflictException('The candidate is no longer an active member');
      }

      const now = new Date();
      await tx.clubMember.update({ where: { id: president.id }, data: { leftAt: now } });
      await tx.clubMember.update({ where: { id: candidate.id }, data: { leftAt: now } });
      await tx.clubMember.create({
        data: { userId: president.userId, clubId: transfer.clubId, role: ClubMemberRole.MANAGER, joinedAt: now },
      });
      await tx.clubMember.create({
        data: { userId: candidate.userId, clubId: transfer.clubId, role: ClubMemberRole.PRESIDENT, joinedAt: now },
      });

      return tx.presidencyTransfer.update({
        where: { id: transferId },
        data: { status: PresidencyTransferStatus.APPROVED, decidedAt: now, decidedById: adminId },
      });
    });
  }

  listPending() {
    return this.prisma.presidencyTransfer.findMany({
      where: { status: PresidencyTransferStatus.PENDING },
      orderBy: { createdAt: 'asc' },
      select: {
        id: true,
        status: true,
        createdAt: true,
        club: { select: { id: true, name: true } },
        requestedBy: { select: { id: true, firstName: true, lastName: true } },
        candidate: { select: { id: true, firstName: true, lastName: true } },
      },
    });
  }

  private async findOrFail(transferId: string) {
    const transfer = await this.prisma.presidencyTransfer.findUnique({ where: { id: transferId } });
    if (!transfer) {
      throw new NotFoundException('Transfer request not found');
    }
    return transfer;
  }

  private assertPending(status: PresidencyTransferStatus) {
    if (status !== PresidencyTransferStatus.PENDING) {
      throw new ConflictException(`Transfer request is already ${status.toLowerCase()}`);
    }
  }
}
