// Usage: npm run admin:promote -- <email>
// Promotes an existing user to ADMIN. Needed once to bootstrap the first admin.
import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, SystemRole } from '../generated/prisma/client';

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  if (!email) {
    throw new Error('Usage: npm run admin:promote -- <email>');
  }

  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
  });
  try {
    const user = await prisma.user.update({
      where: { email },
      data: { systemRole: SystemRole.ADMIN },
      select: { id: true, email: true, systemRole: true },
    });
    console.log(`Promoted: ${user.email} (${user.id}) -> ${user.systemRole}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
