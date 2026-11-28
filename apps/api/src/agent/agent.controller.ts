import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  agentActivationRequestSchema,
  agentConversationParamSchema,
  agentConversationSchema,
  agentConversationSummarySchema,
  agentSendRequestSchema,
  agentStatusSchema,
  agentUploadSchema,
  idParamSchema,
  type AgentUpload,
  type AgentConversation,
  type AgentConversationSummary,
  type AgentStatus,
  type AgentStreamEvent,
} from '@platin/contracts';
import type { Response } from 'express';
import { createZodDto, ZodSerializerDto } from 'nestjs-zod';
import { AuthUser, CurrentUser } from '../common/current-user.decorator';
import { AgentService } from './agent.service';
import { MAX_UPLOAD_BYTES, type UploadedFile as File, UploadsService } from './uploads.service';

class StatusDto extends createZodDto(agentStatusSchema) {}
class ActivationDto extends createZodDto(agentActivationRequestSchema) {}
class SummaryDto extends createZodDto(agentConversationSummarySchema) {}
class ConversationDto extends createZodDto(agentConversationSchema) {}
class ConversationParamDto extends createZodDto(agentConversationParamSchema) {}
class SendDto extends createZodDto(agentSendRequestSchema) {}
class IdParamDto extends createZodDto(idParamSchema) {}
class UploadDto extends createZodDto(agentUploadSchema) {}

/** The agent (iteration 17). Everything but the status needs the plan and the consent. */
@Controller('agent')
export class AgentController {
  constructor(
    private readonly agent: AgentService,
    private readonly uploads: UploadsService,
  ) {}

  @Get('status')
  @ZodSerializerDto(StatusDto)
  status(@CurrentUser() user: AuthUser): Promise<AgentStatus> {
    return this.agent.status(user.id);
  }

  /** AGT-07: accepting the consent of `consentVersion` turns the agent on. */
  @Post('activation')
  @HttpCode(200)
  @ZodSerializerDto(StatusDto)
  activate(@CurrentUser() user: AuthUser, @Body() _body: ActivationDto): Promise<AgentStatus> {
    return this.agent.activate(user.id);
  }

  /** AGT-07: off, and the conversations are deleted. */
  @Delete('activation')
  @ZodSerializerDto(StatusDto)
  deactivate(@CurrentUser() user: AuthUser): Promise<AgentStatus> {
    return this.agent.deactivate(user.id);
  }

  @Get('conversations')
  @ZodSerializerDto([SummaryDto])
  list(@CurrentUser() user: AuthUser): Promise<AgentConversationSummary[]> {
    return this.agent.list(user.id);
  }

  @Get('conversations/:id')
  @ZodSerializerDto(ConversationDto)
  get(@CurrentUser() user: AuthUser, @Param() params: IdParamDto): Promise<AgentConversation> {
    return this.agent.get(user.id, params.id);
  }

  @Delete('conversations/:id')
  @HttpCode(204)
  async remove(@CurrentUser() user: AuthUser, @Param() params: IdParamDto): Promise<void> {
    await this.agent.remove(user.id, params.id);
  }

  @Delete('conversations')
  @HttpCode(204)
  async removeAll(@CurrentUser() user: AuthUser): Promise<void> {
    await this.agent.removeAll(user.id);
  }

  /** IMP-01/06: a statement (PDF or photo) or a broker's file (CSV, XLSX), up to 10 MB. */
  @Post('uploads')
  @ZodSerializerDto(UploadDto)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_UPLOAD_BYTES, files: 1 } }))
  async upload(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: File | undefined,
  ): Promise<AgentUpload> {
    await this.agent.assertReady(user.id);
    return this.uploads.create(user.id, file);
  }

  /**
   * AGT-02: the answer as server-sent events. The checks (plan, consent, daily limit) run first
   * and fail as a normal Problem Details response; after that, errors arrive as an event.
   */
  @Post('conversations/:id/messages')
  async send(
    @CurrentUser() user: AuthUser,
    @Param() params: ConversationParamDto,
    @Body() body: SendDto,
    @Res() res: Response,
  ): Promise<void> {
    const turn = await this.agent.start(user.id, params.id, body.text, body.uploadId);
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    const emit = (event: AgentStreamEvent) => {
      if (!res.writableEnded) res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    await this.agent.run(turn, emit);
    res.end();
  }
}
