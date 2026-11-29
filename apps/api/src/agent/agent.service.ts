import { HttpStatus, Inject, Injectable, Logger } from '@nestjs/common';
import {
  AGENT_CONSENT_VERSION,
  agentBlockSchema,
  type AgentBlock,
  type AgentConversation,
  type AgentConversationSummary,
  type AgentMessage,
  type AgentProposal,
  type AgentStatus,
  type AgentStreamEvent,
} from '@platin/contracts';
import type { Currency } from '@platin/domain';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AppException } from '../common/app-exception';
import { ClockService } from '../common/clock.service';
import type { AgentConversation as ConversationRow, AgentMessage as MessageRow, Prisma } from '../generated/prisma/client';
import { EntitlementsService } from '../plans/entitlements.service';
import { PrismaService } from '../prisma/prisma.service';
import { AgentConfig } from './agent-config';
import { AgentUsageService } from './agent-usage.service';
import { agentInstructions } from './instructions';
import {
  LLM_CLIENT,
  type LlmClient,
  type LlmMessage,
  type LlmToolCall,
  LlmUnavailableError,
} from './llm/llm-client';
import { ProposalsService } from './proposals.service';
import { HoldingsImportService } from './holdings-import.service';
import { StatementImportService } from './statement-import.service';
import { UploadsService } from './uploads.service';
import { ActionTools } from './tools/action-tools';
import { ReadTools } from './tools/read-tools';
import { type AgentTool, idsIn, type ToolContext, toLlmTool, toolArguments } from './tools/tool';
import { UI_TOOLS } from './tools/ui-tools';

const DAY_MS = 24 * 60 * 60 * 1000;
/** AGT-09: conversations are kept 30 days after their last message. */
export const CONVERSATION_KEPT_DAYS = 30;
/** Model calls per message: enough to look up a few things and answer. */
const MAX_ROUNDS = 6;
/** Messages of the conversation sent back to the model. */
const HISTORY = 40;
/** A tool result longer than this is cut (tokens cost money). */
const MAX_RESULT_CHARS = 16_000;

/** A message that passed the checks and is ready to be answered. */
export interface AgentTurn {
  userId: string;
  conversation: ConversationRow;
  isNew: boolean;
}

/** The result of running a tool, as the model sees it. */
type ToolOutcome = { ok: true; result: unknown } | { ok: false; code: string; detail: string };

const blocksSchema = z.array(agentBlockSchema);

/** AGT-01 to 03, 07 to 09: activation, conversations and the loop of each message. */
@Injectable()
export class AgentService {
  private readonly logger = new Logger(AgentService.name);
  private readonly tools: Map<string, AgentTool>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly usage: AgentUsageService,
    private readonly entitlements: EntitlementsService,
    private readonly config: AgentConfig,
    @Inject(LLM_CLIENT) private readonly llm: LlmClient | null,
    private readonly proposals: ProposalsService,
    private readonly uploads: UploadsService,
    readTools: ReadTools,
    actionTools: ActionTools,
    statements: StatementImportService,
    holdings: HoldingsImportService,
  ) {
    this.tools = new Map(
      [
        ...readTools.all(),
        statements.tool(),
        holdings.tool(),
        ...UI_TOOLS,
        ...actionTools.all(),
      ].map((tool) => [
        tool.name,
        tool,
      ]),
    );
  }

  /** The tools as the model sees them (the evaluation set uses the same ones). */
  toolDefinitions() {
    return [...this.tools.values()].map(toLlmTool);
  }

  // ---------- Status and activation (AGT-07, AGT-08) ----------

  async status(userId: string): Promise<AgentStatus> {
    const [user, inPlan, usage] = await Promise.all([
      this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: { agentEnabledAt: true, agentConsentVersion: true },
      }),
      this.entitlements.includes(userId, 'agent'),
      this.usage.usage(userId),
    ]);
    const enabled = isEnabled(user);
    return {
      available: this.llm !== null,
      inPlan,
      enabled,
      enabledAt: enabled ? (user.agentEnabledAt as Date).toISOString() : null,
      consentVersion: AGENT_CONSENT_VERSION,
      provider: this.llm?.provider ?? '',
      usage,
    };
  }

  /** AGT-07: the explicit consent. Needs the plan and a configured provider. */
  async activate(userId: string): Promise<AgentStatus> {
    this.assertAvailable();
    await this.entitlements.assertFeature(userId, 'agent');
    await this.prisma.user.update({
      where: { id: userId },
      data: { agentEnabledAt: this.clock.now(), agentConsentVersion: AGENT_CONSENT_VERSION },
    });
    return this.status(userId);
  }

  /** AGT-07: turning it off deletes the conversations (and, later, proposals and files). */
  async deactivate(userId: string): Promise<AgentStatus> {
    await this.prisma.$transaction([
      this.prisma.agentConversation.deleteMany({ where: { userId } }),
      this.prisma.agentUpload.deleteMany({ where: { userId } }),
      this.prisma.user.update({
        where: { id: userId },
        data: { agentEnabledAt: null, agentConsentVersion: null },
      }),
    ]);
    return this.status(userId);
  }

  // ---------- Conversations (AGT-01, AGT-09) ----------

  async list(userId: string): Promise<AgentConversationSummary[]> {
    await this.assertReady(userId);
    await this.cleanup(userId);
    const rows = await this.prisma.agentConversation.findMany({
      where: { userId },
      orderBy: { lastMessageAt: 'desc' },
      take: 100,
    });
    return rows.map(toSummary);
  }

  async get(userId: string, id: string): Promise<AgentConversation> {
    await this.assertReady(userId);
    const row = await this.owned(userId, id);
    const messages = await this.prisma.agentMessage.findMany({
      where: { conversationId: id, role: { in: ['USER', 'ASSISTANT'] } },
      orderBy: { seq: 'asc' },
    });
    // The assistant's tool calls are steps of an answer, not messages to show.
    const shown = messages.filter((message) => message.toolCalls === null);
    const proposals = await this.proposals.byIds(
      userId,
      shown.map((message) => message.proposalId).filter((value): value is string => !!value),
    );
    return {
      ...toSummary(row),
      messages: shown.map((message) =>
        toMessage(message, message.proposalId ? (proposals.get(message.proposalId) ?? null) : null),
      ),
    };
  }

  async remove(userId: string, id: string): Promise<void> {
    await this.assertReady(userId);
    await this.owned(userId, id);
    await this.prisma.agentConversation.delete({ where: { id } });
  }

  async removeAll(userId: string): Promise<void> {
    await this.assertReady(userId);
    await this.prisma.agentConversation.deleteMany({ where: { userId } });
  }

  // ---------- A message (AGT-02) ----------

  /**
   * The checks before answering: they throw as a normal error response, before the stream
   * starts. Saves the person's message.
   */
  async start(
    userId: string,
    conversationId: string | 'new',
    text: string,
    uploadId?: string,
  ): Promise<AgentTurn> {
    await this.assertReady(userId);
    await this.usage.assertCanSend(userId);
    await this.cleanup(userId);
    // IMP-01/06: a file goes with the message; the model gets its id to import it.
    const upload = uploadId ? await this.uploads.active(userId, uploadId) : null;
    const isNew = conversationId === 'new';
    let conversation = isNew
      ? await this.prisma.agentConversation.create({
          data: { userId, title: titleOf(text) },
        })
      : await this.owned(userId, conversationId);
    if (upload) {
      conversation = await this.prisma.agentConversation.update({
        where: { id: conversation.id },
        data: { knownIds: { push: upload.id } },
      });
    }
    await this.prisma.agentMessage.create({
      data: {
        conversationId: conversation.id,
        role: 'USER',
        content: text,
        blocks: upload
          ? ([{ kind: 'file', fileName: upload.fileName, uploadId: upload.id }] as Prisma.InputJsonValue)
          : undefined,
      },
    });
    return { userId, conversation, isNew };
  }

  /** Answers the turn, sending events as they happen. Never throws: errors go as an event. */
  async run(turn: AgentTurn, emit: (event: AgentStreamEvent) => void): Promise<void> {
    const { conversation, userId } = turn;
    emit({ type: 'conversation', id: conversation.id, title: conversation.title });
    try {
      const message = await this.answer(turn, emit);
      await this.usage.count(userId, 'messages');
      emit({ type: 'message', message });
    } catch (error) {
      if (error instanceof LlmUnavailableError) {
        this.logger.warn(`Provider error in conversation ${conversation.id}: ${String(error.cause)}`);
        emit({
          type: 'error',
          code: 'AGENT_PROVIDER_ERROR',
          detail: 'The AI provider did not answer',
        });
        return;
      }
      this.logger.error(`Agent turn failed in conversation ${conversation.id}`, error);
      emit({ type: 'error', code: 'INTERNAL_ERROR', detail: 'The agent could not answer' });
    }
  }

  private async answer(
    turn: AgentTurn,
    emit: (event: AgentStreamEvent) => void,
  ): Promise<AgentMessage> {
    const llm = this.llm as LlmClient;
    const { conversation, userId } = turn;
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { name: true, baseCurrency: true },
    });
    const context: ToolContext = {
      userId,
      conversationId: conversation.id,
      today: this.clock.today(),
      knownIds: new Set(conversation.knownIds),
      blocks: [],
      items: [],
      review: null,
      uploadId: null,
    };
    const messages: LlmMessage[] = [
      {
        role: 'system',
        content: agentInstructions({
          today: context.today,
          baseCurrency: user.baseCurrency as Currency,
          name: user.name,
          actions: true,
        }),
      },
      ...(await this.history(conversation.id)),
    ];
    const tools = [...this.tools.values()].map(toLlmTool);
    const failures = new Map<string, number>();
    let tokens = { inputTokens: 0, outputTokens: 0 };
    let content = '';

    for (let round = 0; round < MAX_ROUNDS; round++) {
      const last = round === MAX_ROUNDS - 1;
      let done: { content: string; toolCalls: LlmToolCall[] } | null = null;
      for await (const event of llm.chat({
        model: this.config.chatModel,
        messages,
        tools: last ? [] : tools,
      })) {
        if (event.type === 'text') emit({ type: 'text', delta: event.delta });
        else {
          done = event;
          tokens = {
            inputTokens: tokens.inputTokens + event.usage.inputTokens,
            outputTokens: tokens.outputTokens + event.usage.outputTokens,
          };
        }
      }
      if (!done) throw new LlmUnavailableError('The stream ended without an answer');
      content = done.content;
      if (!done.toolCalls.length) break;

      messages.push({ role: 'assistant', content: done.content, toolCalls: done.toolCalls });
      await this.prisma.agentMessage.create({
        data: {
          conversationId: conversation.id,
          role: 'ASSISTANT',
          content: done.content,
          toolCalls: done.toolCalls as unknown as Prisma.InputJsonValue,
        },
      });
      for (const call of done.toolCalls) {
        emit({ type: 'status', tool: call.name });
        const outcome = await this.runTool(context, call);
        const failed = outcome.ok ? 0 : (failures.get(call.name) ?? 0) + 1;
        failures.set(call.name, failed);
        const text = toolResultText(outcome, failed >= 2);
        if (outcome.ok) for (const id of idsIn(text)) context.knownIds.add(id);
        messages.push({ role: 'tool', toolCallId: call.id, content: text });
        await this.prisma.agentMessage.create({
          data: { conversationId: conversation.id, role: 'TOOL', content: text, toolCallId: call.id },
        });
      }
    }

    // AGT-04/05: what the action tools prepared is one proposal, shown with this answer.
    const proposal = context.items.length
      ? await this.proposals.create(
          userId,
          conversation.id,
          context.items,
          context.review,
          context.uploadId,
        )
      : null;
    // AGT-08: an import counts once it became a proposal.
    if (proposal && context.review) await this.usage.count(userId, 'imports');
    const saved = await this.prisma.agentMessage.create({
      data: {
        conversationId: conversation.id,
        role: 'ASSISTANT',
        content: content || 'No pude armar una respuesta. Probá de nuevo con otras palabras.',
        blocks: context.blocks as unknown as Prisma.InputJsonValue,
        proposalId: proposal?.id ?? null,
        inputTokens: tokens.inputTokens,
        outputTokens: tokens.outputTokens,
      },
    });
    await this.prisma.agentConversation.update({
      where: { id: conversation.id },
      data: { knownIds: [...context.knownIds], lastMessageAt: this.clock.now() },
    });
    // Logs keep ids and tokens, never the content (regla "Privacidad").
    this.logger.log(
      `Agent answered conversation ${conversation.id}: ${tokens.inputTokens} in, ${tokens.outputTokens} out`,
    );
    return toMessage(saved, proposal ? this.proposals.toDto(proposal) : null);
  }

  /** Validates the model's arguments with the tool's schema and runs it. */
  private async runTool(context: ToolContext, call: LlmToolCall): Promise<ToolOutcome> {
    const tool = this.tools.get(call.name);
    if (!tool) return { ok: false, code: 'UNKNOWN_TOOL', detail: `There is no tool ${call.name}` };
    let args: unknown;
    try {
      args = call.arguments.trim() ? JSON.parse(call.arguments) : {};
    } catch {
      return { ok: false, code: 'INVALID_ARGUMENTS', detail: 'The arguments are not valid JSON' };
    }
    const parsed = tool.input.safeParse(toolArguments(tool, args));
    if (!parsed.success) {
      return {
        ok: false,
        code: 'VALIDATION_FAILED',
        detail: parsed.error.issues
          .map((issue) => `${issue.path.join('.') || '(input)'}: ${issue.message}`)
          .join('; '),
      };
    }
    try {
      if (tool.kind === 'ui') {
        context.blocks.push(tool.run(context, parsed.data));
        return { ok: true, result: 'Listo: se muestra debajo de tu respuesta.' };
      }
      if (tool.kind === 'action') {
        // Only ids that a read tool returned in this conversation (UNKNOWN_REFERENCE).
        const unknown = idsIn(JSON.stringify(parsed.data)).filter((id) => !context.knownIds.has(id));
        if (unknown.length) {
          return {
            ok: false,
            code: 'UNKNOWN_REFERENCE',
            detail: `Unknown ids: ${unknown.join(', ')}. Look them up with a read tool first.`,
          };
        }
        const prepared = await tool.prepare(context, parsed.data);
        context.items.push({ id: randomUUID(), tool: tool.name, ...prepared });
        return {
          ok: true,
          result: {
            added: prepared.view.title,
            details: prepared.view.details,
            amount: prepared.view.amount,
            ...(prepared.view.missingCategory
              ? {
                  missingCategory:
                    'Falta la categoría: la persona la elige en la propuesta, o preguntale con ofrecer_opciones.',
                }
              : {}),
            note: 'Quedó en la propuesta; nada se guarda hasta que la persona confirme.',
          },
        };
      }
      return { ok: true, result: await tool.run(context, parsed.data) };
    } catch (error) {
      if (error instanceof AppException) {
        return { ok: false, code: error.code, detail: error.message };
      }
      if (error instanceof z.ZodError) {
        return { ok: false, code: 'VALIDATION_FAILED', detail: error.message };
      }
      this.logger.error(`Tool ${call.name} failed`, error);
      return { ok: false, code: 'INTERNAL_ERROR', detail: 'The tool failed' };
    }
  }

  /** The last messages, without a tool result whose call was cut off. */
  private async history(conversationId: string): Promise<LlmMessage[]> {
    const rows = (
      await this.prisma.agentMessage.findMany({
        where: { conversationId },
        orderBy: { seq: 'desc' },
        take: HISTORY,
      })
    ).reverse();
    while (rows.length && rows[0].role === 'TOOL') rows.shift();
    return rows.map(toLlmMessage);
  }

  // ---------- Checks ----------

  private assertAvailable(): void {
    if (!this.llm) {
      throw new AppException(
        'AGENT_UNAVAILABLE',
        HttpStatus.SERVICE_UNAVAILABLE,
        'The agent is not configured on this server',
      );
    }
  }

  /** Configured, in the plan and accepted (AGT-07). */
  async assertReady(userId: string): Promise<void> {
    this.assertAvailable();
    await this.entitlements.assertFeature(userId, 'agent');
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { agentEnabledAt: true, agentConsentVersion: true },
    });
    if (!isEnabled(user)) {
      throw new AppException(
        'AGENT_NOT_ENABLED',
        HttpStatus.FORBIDDEN,
        'Accept the agent consent first',
      );
    }
  }

  private async owned(userId: string, id: string): Promise<ConversationRow> {
    const row = await this.prisma.agentConversation.findFirst({ where: { id, userId } });
    if (!row) throw AppException.notFound('Conversation not found');
    return row;
  }

  /** No cron (ADR 0026): conversations older than 30 days go away when the agent is used. */
  private async cleanup(userId: string): Promise<void> {
    const limit = new Date(this.clock.now().getTime() - CONVERSATION_KEPT_DAYS * DAY_MS);
    await this.prisma.agentConversation.deleteMany({
      where: { userId, lastMessageAt: { lt: limit } },
    });
    await this.uploads.cleanup();
  }
}

function isEnabled(user: { agentEnabledAt: Date | null; agentConsentVersion: string | null }) {
  return user.agentEnabledAt !== null && user.agentConsentVersion === AGENT_CONSENT_VERSION;
}

function titleOf(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim();
  return line.length > 60 ? `${line.slice(0, 57)}…` : line;
}

function toSummary(row: ConversationRow): AgentConversationSummary {
  return {
    id: row.id,
    title: row.title,
    lastMessageAt: row.lastMessageAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
  };
}

function toMessage(row: MessageRow, proposal: AgentProposal | null = null): AgentMessage {
  const blocks = blocksSchema.safeParse(row.blocks ?? []);
  return {
    id: row.id,
    role: row.role === 'USER' ? 'USER' : 'ASSISTANT',
    content: row.content,
    blocks: blocks.success ? (blocks.data as AgentBlock[]) : [],
    proposal,
    createdAt: row.createdAt.toISOString(),
  };
}

function toLlmMessage(row: MessageRow): LlmMessage {
  switch (row.role) {
    case 'USER': {
      const file = blocksSchema
        .safeParse(row.blocks ?? [])
        .data?.find((block) => block.kind === 'file');
      return {
        role: 'user',
        content: file
          ? `${row.content}\n\n[Archivo adjunto: "${file.fileName}", uploadId ${file.uploadId}]`
          : row.content,
      };
    }
    case 'TOOL':
      return { role: 'tool', toolCallId: row.toolCallId ?? '', content: row.content };
    case 'ASSISTANT':
      return {
        role: 'assistant',
        content: row.content,
        toolCalls: (row.toolCalls as LlmToolCall[] | null) ?? undefined,
      };
  }
}

function toolResultText(outcome: ToolOutcome, giveUp: boolean): string {
  if (!outcome.ok) {
    return JSON.stringify({
      error: { code: outcome.code, detail: outcome.detail },
      ...(giveUp
        ? { instruction: 'Falló dos veces seguidas: explicale a la persona qué falló y no lo intentes de nuevo.' }
        : {}),
    });
  }
  const text = typeof outcome.result === 'string' ? outcome.result : JSON.stringify(outcome.result);
  return text.length > MAX_RESULT_CHARS
    ? `${text.slice(0, MAX_RESULT_CHARS)}… (resultado recortado: pedí con filtros más chicos)`
    : text;
}
