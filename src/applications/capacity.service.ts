import { Injectable } from '@nestjs/common';
import { ApplicationStatus, Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

type Tx = Prisma.TransactionClient;

// Capacity decisions are made inside transactions that first lock the event row,
// so two concurrent applications/decisions for one event cannot both take the last seat.
@Injectable()
export class CapacityService {
  constructor(private readonly prisma: PrismaService) {}

  async lockEvent(tx: Tx, eventId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM "Event" WHERE id = ${eventId} FOR UPDATE`;
  }

  countAccepted(tx: Tx | PrismaService, eventId: string): Promise<number> {
    return tx.application.count({
      where: { eventId, status: ApplicationStatus.ACCEPTED },
    });
  }

  // Moves the earliest WAITLISTED applications to ACCEPTED while seats are free.
  // Returns how many were promoted. Must run inside the caller's transaction.
  async promoteFromWaitlist(tx: Tx, eventId: string): Promise<number> {
    const event = await tx.event.findUniqueOrThrow({
      where: { id: eventId },
      select: { capacity: true },
    });
    const accepted = await this.countAccepted(tx, eventId);
    const free =
      event.capacity === null ? undefined : Math.max(event.capacity - accepted, 0);
    if (free === 0) {
      return 0;
    }

    const candidates = await tx.application.findMany({
      where: { eventId, status: ApplicationStatus.WAITLISTED },
      orderBy: { appliedAt: 'asc' },
      take: free,
      select: { id: true },
    });
    if (candidates.length === 0) {
      return 0;
    }

    await tx.application.updateMany({
      where: { id: { in: candidates.map((c) => c.id) } },
      data: { status: ApplicationStatus.ACCEPTED },
    });
    return candidates.length;
  }
}
