import { Body, Controller, HttpCode, Param, Patch, Post } from '@nestjs/common';
import {
  agentProposalSchema,
  confirmProposalRequestSchema,
  idParamSchema,
  proposalItemParamSchema,
  updateProposalItemRequestSchema,
  type AgentProposal,
} from '@platin/contracts';
import { createZodDto, ZodSerializerDto } from 'nestjs-zod';
import { AuthUser, CurrentUser } from '../common/current-user.decorator';
import { AgentService } from './agent.service';
import { ProposalsService } from './proposals.service';

class ProposalDto extends createZodDto(agentProposalSchema) {}
class ConfirmDto extends createZodDto(confirmProposalRequestSchema) {}
class UpdateItemDto extends createZodDto(updateProposalItemRequestSchema) {}
class IdParamDto extends createZodDto(idParamSchema) {}
class ItemParamDto extends createZodDto(proposalItemParamSchema) {}

/**
 * AGT-04/05: what the person does with a proposal. Confirming answers 200 also when an item
 * fails: nothing was created and that item carries the error code.
 */
@Controller('agent/proposals')
export class ProposalsController {
  constructor(
    private readonly agent: AgentService,
    private readonly proposals: ProposalsService,
  ) {}

  @Post(':id/confirm')
  @HttpCode(200)
  @ZodSerializerDto(ProposalDto)
  async confirm(
    @CurrentUser() user: AuthUser,
    @Param() params: IdParamDto,
    @Body() body: ConfirmDto,
  ): Promise<AgentProposal> {
    await this.agent.assertReady(user.id);
    return this.proposals.confirm(user.id, params.id, body.itemIds);
  }

  @Patch(':id/items/:itemId')
  @ZodSerializerDto(ProposalDto)
  async updateItem(
    @CurrentUser() user: AuthUser,
    @Param() params: ItemParamDto,
    @Body() body: UpdateItemDto,
  ): Promise<AgentProposal> {
    await this.agent.assertReady(user.id);
    return this.proposals.updateItem(user.id, params.id, params.itemId, body);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  @ZodSerializerDto(ProposalDto)
  async cancel(@CurrentUser() user: AuthUser, @Param() params: IdParamDto): Promise<AgentProposal> {
    await this.agent.assertReady(user.id);
    return this.proposals.cancel(user.id, params.id);
  }

  @Post(':id/undo')
  @HttpCode(200)
  @ZodSerializerDto(ProposalDto)
  async undo(@CurrentUser() user: AuthUser, @Param() params: IdParamDto): Promise<AgentProposal> {
    await this.agent.assertReady(user.id);
    return this.proposals.undo(user.id, params.id);
  }
}
