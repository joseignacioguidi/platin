import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { runAgentEvaluation } from '../agent/evaluation';
import { FundScaleFixService } from '../investments/fund-scale-fix.service';
import { InvestmentsService } from '../investments/investments.service';
import { AppModule } from './app.module';

/** One-off maintenance tasks that run with the API's own services (no HTTP server). */
const TASKS: Record<string, (app: TaskContext, args: readonly string[]) => Promise<void>> = {
  /** Iteration 17: the agent's evaluation set against the real model (scripts/agent-eval). */
  'agent-eval': (app, args) => {
    const dir = args.find((arg) => arg.startsWith('--dir='))?.slice('--dir='.length);
    if (!dir) throw new Error('Pass --dir=<folder with conversation.json and advice.json>');
    return runAgentEvaluation(app, dir);
  },
  /** INV-16 (ADR 0042): values the linked investments at market today. */
  'reconcile-linked-investments': async (app, args) => {
    const dryRun = args.includes('--dry-run');
    const items = await app.get(InvestmentsService).reconcileLinked(dryRun);
    const pending = items.filter((item) => item.action === 'VALUE');
    for (const item of items) {
      const verb =
        item.action === 'VALUE'
          ? dryRun
            ? 'would value'
            : 'valued'
          : item.action === 'OK'
            ? 'matches'
            : item.action === 'NO_PRICE'
              ? 'no price, skipped'
              : 'already valued today, skipped';
      console.log(
        [
          item.userId,
          `${item.account} › ${item.name}`,
          item.symbol ?? '—',
          `balance ${item.currency} ${item.balance}`,
          `value ${item.value}`,
          `difference ${item.difference}`,
          verb,
        ].join(' | '),
      );
    }
    console.log(
      `${items.length} linked investments, ${pending.length} ${dryRun ? 'to value (dry run: nothing written)' : 'valued today'}.`,
    );
  },
  /** Issue #27 (ADR 0052): fixes what was valued with the fund prices 1.000 times too big. */
  'fix-fund-scale': async (app, args) => {
    const dryRun = args.includes('--dry-run');
    const items = await app.get(FundScaleFixService).run(dryRun);
    for (const item of items) {
      console.log(`${item.userId} | ${item.account} › ${item.name} (${item.currency})`);
      for (const change of item.changes) console.log(`    ${change}`);
    }
    console.log(
      `${items.length} investments ${dryRun ? 'to fix (dry run: nothing written)' : 'fixed'}.`,
    );
  },
};

type TaskContext = Awaited<ReturnType<typeof NestFactory.createApplicationContext>>;

/** The task named by --task=<name>, if any. */
export function taskFromArgs(args: readonly string[]): string | undefined {
  return args.find((arg) => arg.startsWith('--task='))?.slice('--task='.length);
}

export async function runTask(name: string, args: readonly string[]): Promise<void> {
  const task = TASKS[name];
  if (!task) {
    Logger.error(`Unknown task "${name}". Known: ${Object.keys(TASKS).join(', ')}`, 'Tasks');
    process.exitCode = 1;
    return;
  }
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: ['error', 'warn'],
  });
  try {
    await task(app, args);
  } catch (error) {
    Logger.error((error as Error).message, 'Tasks');
    process.exitCode = 1;
  } finally {
    await app.close();
  }
}
