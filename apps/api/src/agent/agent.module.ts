import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { CardsModule } from '../cards/cards.module';
import { CategoriesModule } from '../categories/categories.module';
import { CommitmentsModule } from '../commitments/commitments.module';
import { AppConfig } from '../config/app-config';
import { DashboardModule } from '../dashboard/dashboard.module';
import { FixedModule } from '../fixed/fixed.module';
import { GoalsModule } from '../goals/goals.module';
import { InvestmentsModule } from '../investments/investments.module';
import { MovementsModule } from '../movements/movements.module';
import { PlansModule } from '../plans/plans.module';
import { PricesModule } from '../prices/prices.module';
import { RatesModule } from '../rates/rates.module';
import { TextEntryModule } from '../text-entry/text-entry.module';
import { TransactionsModule } from '../transactions/transactions.module';
import { TransfersModule } from '../transfers/transfers.module';
import { agentConfigFrom, AgentConfig, llmClientFrom } from './agent-config';
import { AgentUsageService } from './agent-usage.service';
import { AgentController } from './agent.controller';
import { AgentService } from './agent.service';
import { LLM_CLIENT } from './llm/llm-client';
import { ProposalsController } from './proposals.controller';
import { ProposalsService } from './proposals.service';
import { HoldingsImportService } from './holdings-import.service';
import { StatementImportService } from './statement-import.service';
import { UploadsService } from './uploads.service';
import { ActionTools } from './tools/action-tools';
import { ReadTools } from './tools/read-tools';

/** The AI agent (iteration 17, ADR 0045): conversations, tools and, later, proposals and imports. */
@Module({
  imports: [
    AccountsModule,
    CardsModule,
    CategoriesModule,
    CommitmentsModule,
    DashboardModule,
    FixedModule,
    GoalsModule,
    InvestmentsModule,
    MovementsModule,
    PlansModule,
    PricesModule,
    RatesModule,
    TextEntryModule,
    TransactionsModule,
    TransfersModule,
  ],
  controllers: [AgentController, ProposalsController],
  providers: [
    AgentService,
    AgentUsageService,
    ReadTools,
    ActionTools,
    ProposalsService,
    UploadsService,
    StatementImportService,
    HoldingsImportService,
    { provide: AgentConfig, inject: [AppConfig], useFactory: agentConfigFrom },
    { provide: LLM_CLIENT, inject: [AppConfig], useFactory: llmClientFrom },
  ],
})
export class AgentModule {}
