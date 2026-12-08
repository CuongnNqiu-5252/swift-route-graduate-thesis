import type { AssistantAttachment } from '@/components/assistant/assistant-dnd';
import { streamSse } from '@/lib/api';
import { z } from 'zod';

export interface AssistantTurn {
  role: 'user' | 'assistant';
  text: string;
}

export interface AssistantRouteReference {
  planId: string;
  label: string;
}

const actionFields = {
  id: z.string().min(1),
  label: z.string().min(1),
  variant: z.enum(['primary', 'secondary']),
};

const assistantAction = z.discriminatedUnion('type', [
  z.object({
    ...actionFields,
    type: z.literal('TRIGGER_PLANNING'),
    payload: z.object({ depot_id: z.uuid(), order_count: z.number().int().positive() }),
  }),
  z.object({
    ...actionFields,
    type: z.literal('NAVIGATE'),
    payload: z.object({
      href: z.union([
        z.literal('/orders'),
        z.string().regex(/^\/dispatch(?:\?plan=[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})?$/i),
      ]),
    }),
  }),
]);

export type AssistantAction = z.infer<typeof assistantAction>;
export type AssistantIntent = 'shift_briefing';

const assistantStatus = z.discriminatedUnion('stage', [
  z.object({ stage: z.literal('tool_running'), tools: z.array(z.string().min(1).max(64)).min(1).max(8) }),
  z.object({ stage: z.literal('answering') }),
]);
export type AssistantStatus = z.infer<typeof assistantStatus>;

const tone = z.enum(['neutral', 'info', 'positive', 'warning', 'critical']);

const focusTarget = z.object({
  type: z.enum(['order', 'route']),
  id: z.string().nullish(),
  code: z.string().nullish(),
  plan_id: z.string().nullish(),
});

const tableCell = z.object({
  text: z.string().nullish(),
  tone: tone.nullish(),
  sort_value: z.union([z.number(), z.string()]).nullish(),
});

const tableColumn = z.object({
  key: z.string().min(1),
  label: z.string(),
  align: z.enum(['left', 'right']).nullish(),
  kind: z.enum(['text', 'code', 'number', 'badge', 'datetime']).nullish(),
});

const assistantBlock = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('kpi_grid'),
    title: z.string().nullish(),
    items: z.array(z.object({
      label: z.string(),
      value: z.string(),
      unit: z.string().nullish(),
      sublabel: z.string().nullish(),
      tone: tone.nullish(),
    })).max(32),
  }),
  z.object({
    type: z.literal('table'),
    variant: z.enum(['default', 'comparison']).nullish(),
    title: z.string().nullish(),
    subtitle: z.string().nullish(),
    columns: z.array(tableColumn).min(1).max(24),
    rows: z.array(z.object({
      id: z.string(),
      cells: z.record(z.string(), tableCell),
      focus_target: focusTarget.nullish(),
    })).max(500),
    footnote: z.string().nullish(),
  }),
  z.object({
    type: z.literal('order_timeline'),
    title: z.string(),
    subtitle: z.string().nullish(),
    entries: z.array(z.object({
      order_code: z.string().min(1),
      sequence: z.number().int().positive().nullish(),
      highlighted: z.boolean(),
      status: tableCell.nullish(),
      details: z.array(z.object({
        label: z.string(),
        value: z.string(),
        tone: tone.nullish(),
      })).max(12),
      focus_target: focusTarget.nullish(),
    })).min(1).max(500),
  }),
]);

export type AssistantBlock = z.infer<typeof assistantBlock>;
export type AssistantTableBlock = Extract<AssistantBlock, { type: 'table' }>;
export type AssistantOrderTimelineBlock = Extract<AssistantBlock, { type: 'order_timeline' }>;
export type AssistantTableCell = z.infer<typeof tableCell>;
export type AssistantTone = z.infer<typeof tone>;

// Drops malformed blocks instead of failing the whole stream.
function readBlocks(value: unknown): AssistantBlock[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const parsed = assistantBlock.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

const uuidPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Sends only what the backend validates: valid UUIDs and non-blank labels, never "" or null.
function sanitizeAttachments(attachments: AssistantAttachment[] | undefined): AssistantAttachment[] | undefined {
  const items = (attachments ?? []).slice(0, 4).flatMap((item) => {
    if (item.type !== 'order' && item.type !== 'route') return [];
    const code = item.code?.trim().slice(0, 80);
    if (!code) return [];
    const id = item.id?.trim();
    const planId = item.plan_id?.trim();
    const label = item.label?.trim().slice(0, 160);
    return [{
      type: item.type,
      code,
      ...(id && uuidPattern.test(id) ? { id } : {}),
      ...(label ? { label } : {}),
      ...(planId && uuidPattern.test(planId) ? { plan_id: planId } : {}),
    }];
  });
  return items.length ? items : undefined;
}

function readActions(value: unknown): AssistantAction[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const parsed = assistantAction.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

export const assistantRepository = {
  async stream(
    request: {
      question: string;
      history: AssistantTurn[];
      language: 'vi' | 'en';
      plan_id?: string;
      intent?: AssistantIntent;
      attachments?: AssistantAttachment[];
    },
    tenantId: string,
    signal: AbortSignal,
    onEvent: (event: 'delta' | 'context' | 'sources' | 'actions' | 'blocks' | 'status' | 'error' | 'done', value: unknown) => void,
  ) {
    let completed = false;
    await streamSse('/orders/assistant/query', {
      body: { ...request, attachments: sanitizeAttachments(request.attachments) },
      signal,
      headers: { Accept: 'text/event-stream', 'X-Tenant-Id': tenantId },
      onEvent(event, data) {
        if (event === 'status') {
          const parsed = assistantStatus.safeParse(JSON.parse(data));
          if (parsed.success) onEvent(event, parsed.data);
          return;
        }
        if (event === 'actions') {
          onEvent(event, readActions(JSON.parse(data)));
          return;
        }
        if (event === 'blocks') {
          onEvent(event, readBlocks(JSON.parse(data)));
          return;
        }
        if (event !== 'context' && event !== 'sources' && event !== 'delta' && event !== 'error' && event !== 'done') return;
        if (event === 'done' || event === 'error') completed = true;
        onEvent(event, JSON.parse(data));
      },
    });
    if (!completed && !signal.aborted) throw new Error('Incomplete assistant stream');
  },
};
