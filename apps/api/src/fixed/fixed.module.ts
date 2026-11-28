import { Module } from '@nestjs/common';
import { AccountsModule } from '../accounts/accounts.module';
import { CategoriesModule } from '../categories/categories.module';
import { CardsModule } from '../cards/cards.module';
import { FixedController } from './fixed.controller';
import { FixedService } from './fixed.service';

@Module({
  imports: [AccountsModule, CategoriesModule, CardsModule],
  controllers: [FixedController],
  providers: [FixedService],
  exports: [FixedService],
})
export class FixedModule {}
