// Shared contract between the AI assistant panel and the dispatch map/panels:
// HTML5 drag payloads, window events and map-focus helpers.

export const ASSISTANT_DND_MIME = 'application/x-swiftroute-entity';
export const MAX_ASSISTANT_ATTACHMENTS = 4;
export const ASSISTANT_ATTACH_EVENT = 'swiftroute:assistant-attach';
export const ASSISTANT_FOCUS_EVENT = 'swiftroute:assistant-focus-entity';
export const ASSISTANT_DRAG_STATE_EVENT = 'swiftroute:assistant-drag-state';
export const ASSISTANT_POINTER_DRAG_EVENT = 'swiftroute:assistant-pointer-drag';
export const ASSISTANT_DROP_TARGET_ATTR = 'data-assistant-drop-target';

const PENDING_FOCUS_KEY = 'swiftroute:pending-assistant-focus';

export type AssistantEntityType = 'order' | 'route';

export interface AssistantAttachment {
  type: AssistantEntityType;
  id?: string;
  code: string;
  label?: string;
  plan_id?: string;
}

export interface AssistantFocusTarget {
  type: AssistantEntityType;
  id?: string | null;
  code?: string | null;
  plan_id?: string | null;
}

export interface AssistantAttachDetail {
  items: AssistantAttachment[];
  open?: boolean;
  prompt?: string;
}

export interface AssistantDragStateDetail {
  active: boolean;
  item?: AssistantAttachment;
}

/** Stable identity used to de-duplicate attachments (type + code, case-insensitive). */
export function attachmentKey(item: Pick<AssistantAttachment, 'type' | 'code' | 'id'>): string {
  return `${item.type}:${(item.code || item.id || '').trim().toUpperCase()}`;
}

function normalizeItems(input: AssistantAttachment | AssistantAttachment[]): AssistantAttachment[] {
  const seen = new Set<string>();
  const items: AssistantAttachment[] = [];
  for (const item of Array.isArray(input) ? input : [input]) {
    if ((item.type !== 'order' && item.type !== 'route') || !item.code?.trim()) continue;
    const key = attachmentKey(item);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ ...item, code: item.code.trim() });
  }
  return items;
}

/** True when a drag carries an assistant entity. Safe in dragenter/dragover, where getData is hidden. */
export function hasAssistantDragData(dt: DataTransfer | null | undefined): boolean {
  return Boolean(dt && Array.from(dt.types).includes(ASSISTANT_DND_MIME));
}

/** Call from onDragStart of a dedicated drag handle. Also lights up the assistant drop dock. */
export function writeAssistantDragData(dt: DataTransfer, input: AssistantAttachment | AssistantAttachment[]): void {
  const items = normalizeItems(input).slice(0, MAX_ASSISTANT_ATTACHMENTS);
  if (!items.length) return;
  dt.setData(ASSISTANT_DND_MIME, JSON.stringify(items));
  dt.setData('text/plain', items.map((item) => item.code).join(', '));
  dt.effectAllowed = 'copy';
  setAssistantDragState(true, items[0]);
}

/** Parses a drop payload defensively; returns [] for anything that is not a valid entity list. */
export function readAssistantDragData(dt: DataTransfer | null | undefined): AssistantAttachment[] {
  if (!dt) return [];
  try {
    const raw = dt.getData(ASSISTANT_DND_MIME);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return normalizeItems(Array.isArray(parsed) ? (parsed as AssistantAttachment[]) : []).slice(0, MAX_ASSISTANT_ATTACHMENTS);
  } catch {
    return [];
  }
}

/** Call from onDragEnd or pointerup so the drop dock hides again. */
export function setAssistantDragState(active: boolean, item?: AssistantAttachment): void {
  if (typeof window === 'undefined') return;
  if (!active) notifyAssistantPointerDrag(null);
  window.dispatchEvent(new CustomEvent<AssistantDragStateDetail>(ASSISTANT_DRAG_STATE_EVENT, { detail: { active, item } }));
}

/** Broadcasts the live pointer coordinates during a MapLibre pointer drag so AI drop zones highlight. */
export function notifyAssistantPointerDrag(point: { x: number; y: number } | null): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<{ x: number; y: number } | null>(ASSISTANT_POINTER_DRAG_EVENT, { detail: point }));
}

/** Finds the assistant drop zone (open drawer, navbar AI button, or floating dock) under screen coordinates. */
export function findAssistantDropTarget(x: number, y: number): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  return document.elementFromPoint(x, y)?.closest<HTMLElement>(`[${ASSISTANT_DROP_TARGET_ATTR}="true"]`) ?? null;
}

/** One-click "Ask AI": attaches entities to the composer and (by default) opens the panel. */
export function attachEntityToAssistant(
  input: AssistantAttachment | AssistantAttachment[],
  options?: { open?: boolean; prompt?: string },
): void {
  if (typeof window === 'undefined') return;
  const items = normalizeItems(input);
  if (!items.length) return;
  window.dispatchEvent(new CustomEvent<AssistantAttachDetail>(ASSISTANT_ATTACH_EVENT, {
    detail: { items, open: options?.open ?? true, prompt: options?.prompt },
  }));
}

/** Asks the dispatch page to select the route/order and frame it on the map. */
export function focusEntityOnDispatchMap(target: AssistantFocusTarget): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<AssistantFocusTarget>(ASSISTANT_FOCUS_EVENT, { detail: target }));
}

/** Remembers a focus request made outside /dispatch so the page can apply it once mounted. */
export function stagePendingMapFocus(target: AssistantFocusTarget): void {
  try {
    window.sessionStorage.setItem(PENDING_FOCUS_KEY, JSON.stringify(target));
  } catch {
    // Storage may be unavailable (private mode); focus is best-effort.
  }
}

/** Returns and clears the staged focus request, if any. */
export function consumePendingMapFocus(): AssistantFocusTarget | null {
  try {
    const raw = window.sessionStorage.getItem(PENDING_FOCUS_KEY);
    if (!raw) return null;
    window.sessionStorage.removeItem(PENDING_FOCUS_KEY);
    const parsed = JSON.parse(raw) as AssistantFocusTarget;
    return parsed && (parsed.type === 'order' || parsed.type === 'route') ? parsed : null;
  } catch {
    return null;
  }
}
