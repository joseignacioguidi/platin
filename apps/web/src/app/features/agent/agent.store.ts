import {
  HttpClient,
  HttpDownloadProgressEvent,
  HttpErrorResponse,
  HttpEventType,
} from '@angular/common/http';
import { computed, inject, Injectable, signal } from '@angular/core';
import {
  AGENT_CONSENT_VERSION,
  parseAgentStream,
  problemDetailsSchema,
  type AgentConversation,
  type AgentConversationSummary,
  type AgentMessage,
  type AgentProposal,
  type AgentStatus,
  type AgentStreamEvent,
  type AgentUpload,
} from '@platin/contracts';
import { firstValueFrom } from 'rxjs';
import { API } from '../../core/api';
import { type DataKey, RefreshBus } from '../../core/data/refresh-bus';
import { errorMessage } from '../../core/errors';
import { AGENT_ERRORS, AGENT_TEXTS } from './agent.texts';

/** The answer while it is being written. */
export interface PendingAnswer {
  text: string;
  /** The tool running now, if any. */
  tool: string | null;
}

/**
 * The agent's state, shared by the panel and the profile (AGT-01): the open conversation stays
 * while the person navigates or closes the panel.
 */
@Injectable({ providedIn: 'root' })
export class AgentStore {
  private readonly http = inject(HttpClient);
  private readonly bus = inject(RefreshBus);

  readonly status = signal<AgentStatus | null>(null);
  readonly conversationId = signal<string | null>(null);
  readonly messages = signal<AgentMessage[]>([]);
  readonly pending = signal<PendingAnswer | null>(null);
  readonly error = signal<string | null>(null);
  /** The desktop panel is open. */
  readonly panelOpen = signal(false);

  readonly sending = computed(() => this.pending() !== null);
  readonly available = computed(() => this.status()?.available === true);
  readonly enabled = computed(() => this.status()?.enabled === true);
  readonly atLimit = computed(() => {
    const usage = this.status()?.usage;
    return !!usage && usage.maxMessagesPerDay !== null && usage.messagesToday >= usage.maxMessagesPerDay;
  });

  private statusLoad: Promise<void> | null = null;

  /** Loads the status once (the shell needs it to show the button). */
  ensureStatus(): Promise<void> {
    this.statusLoad ??= this.loadStatus();
    return this.statusLoad;
  }

  async loadStatus(): Promise<void> {
    try {
      this.status.set(await firstValueFrom(this.http.get<AgentStatus>(`${API}/agent/status`)));
    } catch {
      // Without the status the button stays hidden; the rest of the app keeps working.
      this.statusLoad = null;
    }
  }

  async activate(): Promise<void> {
    this.status.set(
      await firstValueFrom(
        this.http.post<AgentStatus>(`${API}/agent/activation`, {
          consentVersion: AGENT_CONSENT_VERSION,
        }),
      ),
    );
  }

  async deactivate(): Promise<void> {
    this.status.set(await firstValueFrom(this.http.delete<AgentStatus>(`${API}/agent/activation`)));
    this.newConversation();
  }

  newConversation(): void {
    this.conversationId.set(null);
    this.messages.set([]);
    this.error.set(null);
  }

  async open(id: string): Promise<void> {
    const conversation = await firstValueFrom(
      this.http.get<AgentConversation>(`${API}/agent/conversations/${id}`),
    );
    this.conversationId.set(conversation.id);
    this.messages.set(conversation.messages);
    this.error.set(null);
  }

  list(): Promise<AgentConversationSummary[]> {
    return firstValueFrom(this.http.get<AgentConversationSummary[]>(`${API}/agent/conversations`));
  }

  async remove(id: string): Promise<void> {
    await firstValueFrom(this.http.delete(`${API}/agent/conversations/${id}`));
    if (this.conversationId() === id) this.newConversation();
  }

  async removeAll(): Promise<void> {
    await firstValueFrom(this.http.delete(`${API}/agent/conversations`));
    this.newConversation();
  }

  // ---------- Proposals (AGT-04, 05) ----------

  /** Confirms the checked items; on success, reloads what they touched. */
  async confirm(proposal: AgentProposal, itemIds: string[]): Promise<AgentProposal> {
    const result = await firstValueFrom(
      this.http.post<AgentProposal>(`${API}/agent/proposals/${proposal.id}/confirm`, { itemIds }),
    );
    this.replace(result);
    if (result.status === 'CONFIRMED') this.invalidate(result);
    return result;
  }

  async updateItem(
    proposal: AgentProposal,
    itemId: string,
    changes: { checked?: boolean; categoryId?: string; edited?: true },
  ): Promise<AgentProposal> {
    const result = await firstValueFrom(
      this.http.patch<AgentProposal>(
        `${API}/agent/proposals/${proposal.id}/items/${itemId}`,
        changes,
      ),
    );
    this.replace(result);
    return result;
  }

  async cancel(proposal: AgentProposal): Promise<void> {
    this.replace(
      await firstValueFrom(
        this.http.post<AgentProposal>(`${API}/agent/proposals/${proposal.id}/cancel`, {}),
      ),
    );
  }

  async undo(proposal: AgentProposal): Promise<void> {
    const result = await firstValueFrom(
      this.http.post<AgentProposal>(`${API}/agent/proposals/${proposal.id}/undo`, {}),
    );
    this.replace(result);
    this.invalidate(proposal);
  }

  /** BOT-03 in the agent: "la próxima vez *coto* va a Supermercado". */
  async createRule(pattern: string, categoryId: string): Promise<void> {
    await firstValueFrom(this.http.post(`${API}/merchant-rules`, { pattern, categoryId }));
    this.bus.invalidate('text-entry', 'categories');
  }

  private replace(proposal: AgentProposal): void {
    this.messages.update((list) =>
      list.map((message) => (message.proposal?.id === proposal.id ? { ...message, proposal } : message)),
    );
  }

  private invalidate(proposal: AgentProposal): void {
    const keys = new Set(
      proposal.items.filter((item) => item.status === 'DONE').flatMap((item) => item.view.affects),
    );
    this.bus.invalidate(...([...keys] as DataKey[]));
  }

  /** IMP-01/06: the file goes first; the message carries its id. */
  upload(file: File): Promise<AgentUpload> {
    const body = new FormData();
    body.append('file', file, file.name);
    return firstValueFrom(this.http.post<AgentUpload>(`${API}/agent/uploads`, body));
  }

  /** AGT-02: sends a message and reads the answer as it arrives. */
  send(text: string, upload: AgentUpload | null = null): Promise<void> {
    const content = text.trim();
    if (!content || this.sending()) return Promise.resolve();
    this.error.set(null);
    this.messages.update((list) => [...list, localMessage(content, upload)]);
    this.pending.set({ text: '', tool: null });
    const id = this.conversationId() ?? 'new';
    let handled = 0;

    return new Promise<void>((resolve) => {
      const finish = () => {
        this.pending.set(null);
        void this.loadStatus();
        resolve();
      };
      this.http
        .post(
          `${API}/agent/conversations/${id}/messages`,
          upload ? { text: content, uploadId: upload.id } : { text: content },
          { observe: 'events', reportProgress: true, responseType: 'text' },
        )
        .subscribe({
          next: (event) => {
            const body =
              event.type === HttpEventType.DownloadProgress
                ? ((event as HttpDownloadProgressEvent).partialText ?? '')
                : event.type === HttpEventType.Response
                  ? `${event.body ?? ''}\n\n`
                  : null;
            if (body === null) return;
            const { events } = parseAgentStream(body);
            for (const streamed of events.slice(handled)) this.apply(streamed);
            handled = events.length;
          },
          error: (error: unknown) => {
            this.error.set(problemMessage(error));
            finish();
          },
          complete: finish,
        });
    });
  }

  private apply(event: AgentStreamEvent): void {
    switch (event.type) {
      case 'conversation':
        this.conversationId.set(event.id);
        return;
      case 'status':
        // A tool started: the text before it was a preamble.
        this.pending.set({ text: '', tool: event.tool });
        return;
      case 'text':
        this.pending.update((pending) => ({ text: (pending?.text ?? '') + event.delta, tool: null }));
        return;
      case 'message':
        this.messages.update((list) => [...list, event.message]);
        this.pending.set(null);
        return;
      case 'error':
        this.error.set(AGENT_ERRORS[event.code] ?? AGENT_TEXTS.failed);
        return;
    }
  }
}

function localMessage(content: string, upload: AgentUpload | null): AgentMessage {
  return {
    id: `local-${Date.now()}`,
    role: 'USER',
    content,
    blocks: upload ? [{ kind: 'file', fileName: upload.fileName, uploadId: upload.id }] : [],
    proposal: null,
    createdAt: new Date().toISOString(),
  };
}

/** With `responseType: 'text'` the Problem Details arrive as text. */
function problemMessage(error: unknown): string {
  if (error instanceof HttpErrorResponse && typeof error.error === 'string') {
    try {
      const problem = problemDetailsSchema.safeParse(JSON.parse(error.error));
      if (problem.success) {
        if (problem.data.code === 'AGENT_LIMIT_REACHED') {
          return AGENT_TEXTS.limitReached(problem.data.limit ?? 0);
        }
        const known = AGENT_ERRORS[problem.data.code];
        if (known) return known;
        return errorMessage(new HttpErrorResponse({ error: problem.data, status: error.status }));
      }
    } catch {
      // Not JSON: the generic message below.
    }
  }
  return errorMessage(error);
}
