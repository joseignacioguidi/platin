import { HttpStatus, Injectable } from '@nestjs/common';
import type { AgentUsage } from '@platin/contracts';
import { firstDayOf, periodOf } from '@platin/domain';
import { AppException } from '../common/app-exception';
import { ClockService } from '../common/clock.service';
import { toDbDate as dbDate } from '../common/serialize';
import { PlansService } from '../plans/plans.service';
import { PrismaService } from '../prisma/prisma.service';

/** AGT-08: messages a day and imports a month, by the plan's limits. */
@Injectable()
export class AgentUsageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly plans: PlansService,
    private readonly clock: ClockService,
  ) {}

  async usage(userId: string): Promise<AgentUsage> {
    const today = this.clock.today();
    const [{ limits }, day, month] = await Promise.all([
      this.plans.current(userId),
      this.prisma.agentDailyUsage.findUnique({
        where: { userId_day: { userId, day: dbDate(today) } },
      }),
      this.prisma.agentDailyUsage.aggregate({
        where: { userId, day: { gte: dbDate(firstDayOf(periodOf(today))), lte: dbDate(today) } },
        _sum: { imports: true },
      }),
    ]);
    return {
      messagesToday: day?.messages ?? 0,
      maxMessagesPerDay: limits.maxAgentMessagesPerDay,
      importsThisMonth: month._sum.imports ?? 0,
      maxImportsPerMonth: limits.maxAgentImportsPerMonth,
    };
  }

  /** Before sending a message: at the limit, AGENT_LIMIT_REACHED ("50 de 50 hoy"). */
  async assertCanSend(userId: string): Promise<void> {
    const usage = await this.usage(userId);
    const { maxMessagesPerDay: limit, messagesToday: used } = usage;
    if (limit !== null && used >= limit) {
      throw new AppException(
        'AGENT_LIMIT_REACHED',
        HttpStatus.FORBIDDEN,
        `The plan allows ${limit} messages a day to the agent`,
        undefined,
        { resource: 'agentMessages', limit, used },
      );
    }
  }

  /** Before importing a file: at the month's limit, AGENT_IMPORT_LIMIT_REACHED. */
  async assertCanImport(userId: string): Promise<void> {
    const usage = await this.usage(userId);
    const { maxImportsPerMonth: limit, importsThisMonth: used } = usage;
    if (limit !== null && used >= limit) {
      throw new AppException(
        'AGENT_IMPORT_LIMIT_REACHED',
        HttpStatus.FORBIDDEN,
        `The plan allows ${limit} imports a month with the agent`,
        undefined,
        { resource: 'agentImports', limit, used },
      );
    }
  }

  /** Counted after the answer: a provider failure does not count (AGT-08). */
  async count(userId: string, kind: 'messages' | 'imports'): Promise<void> {
    const day = dbDate(this.clock.today());
    await this.prisma.agentDailyUsage.upsert({
      where: { userId_day: { userId, day } },
      create: { userId, day, [kind]: 1 },
      update: { [kind]: { increment: 1 } },
    });
  }
}
