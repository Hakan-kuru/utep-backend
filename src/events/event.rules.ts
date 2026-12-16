import { BadRequestException } from '@nestjs/common';
import { EventType } from '../../generated/prisma/client';

export interface EventRuleInput {
  eventType: EventType;
  location: string | null;
  onlineLink: string | null;
  applicationStartAt: Date;
  applicationEndAt: Date;
  startAt: Date;
  endAt: Date;
}

// applicationStartAt < applicationEndAt < startAt < endAt, and the link/location
// required by the event type must be present.
export function assertEventRules(input: EventRuleInput): void {
  const t = (d: Date) => d.getTime();
  const ordered =
    t(input.applicationStartAt) < t(input.applicationEndAt) &&
    t(input.applicationEndAt) < t(input.startAt) &&
    t(input.startAt) < t(input.endAt);
  if (!ordered) {
    throw new BadRequestException(
      'Dates must satisfy applicationStartAt < applicationEndAt < startAt < endAt',
    );
  }
  if (input.eventType === 'PHYSICAL' && !input.location) {
    throw new BadRequestException('location is required for PHYSICAL events');
  }
  if (input.eventType === 'ONLINE' && !input.onlineLink) {
    throw new BadRequestException('onlineLink is required for ONLINE events');
  }
}
