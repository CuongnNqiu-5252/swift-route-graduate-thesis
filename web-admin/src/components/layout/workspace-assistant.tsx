'use client';

import { createAssistantTextStream } from '@/application/assistant-text-stream';
import { reportDispatchPlanning } from '@/application/dispatch-planning';
import {
  AssistantContextChips,
  AssistantDropDock,
  AssistantPromptPills,
  AssistantSentChips,
  buildAttachmentPrompts,
  useAssistantDragging,
  useAssistantDropTarget,
} from '@/components/assistant/assistant-context-bar';
import { AssistantBlocks } from '@/components/assistant/assistant-blocks';
import {
  ASSISTANT_ATTACH_EVENT,
  attachmentKey,
  focusEntityOnDispatchMap,
  MAX_ASSISTANT_ATTACHMENTS,
  stagePendingMapFocus,
  type AssistantAttachDetail,
  type AssistantAttachment,
  type AssistantFocusTarget,
} from '@/components/assistant/assistant-dnd';
import { tr } from '@/components/assistant/assistant-locale';
import { Button } from '@/components/ui/button';
import { useLocale } from '@/i18n/provider';
import { cn, formatIsoDateTimesInText } from '@/lib/utils';
import {
  assistantRepository,
  type AssistantAction,
  type AssistantBlock,
  type AssistantIntent,
  type AssistantRouteReference,
  type AssistantStatus,
  type AssistantTurn,
} from '@/infrastructure/repositories/assistant.repository';
import { orderRepository } from '@/infrastructure/repositories/order.repository';
import { ApiError } from '@/lib/api';
import { AlignLeft, ArrowRight, Maximize2, Minimize2, Play, Search, Send, Sparkles, Square, Sun, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { toast } from 'sonner';

type Message = AssistantTurn & {
  actions?: AssistantAction[];
  routes?: AssistantRouteReference[];
  blocks?: AssistantBlock[];
  attachments?: AssistantAttachment[];
  error?: string;
  isPlanningReply?: boolean;
  sources?: string[];
  status?: AssistantStatus;
};
type PlanningAction = Extract<AssistantAction, { type: 'TRIGGER_PLANNING' }>;

const defaultSuggestions = ['Tuyến nào có thể gặp mưa chiều nay?', 'Đơn nào có nguy cơ trễ?', 'Kho nào có đơn chờ lâu nhất?', 'Tuyến nào đang chờ xác nhận?'];
const responseError = 'Chưa thể trả lời. Thử lại.';
const planningTool = 'dispatch_plan_remaining_orders';

const sourceLabels: Record<string, string> = {
  workspace_get_capabilities: 'Hướng dẫn SwiftRoute', workspace_get_order_creation_guide: 'Hướng dẫn SwiftRoute', orders_search: 'Đơn hàng',
  dispatch_list_routes: 'Kế hoạch giao hàng', dispatch_get_route: 'Chi tiết tuyến', dispatch_get_selected_route: 'Chi tiết tuyến',
  dispatch_get_weather_risks: 'Dự báo thời tiết theo ETA', dispatch_list_waiting_orders_by_depot: 'Đơn chờ theo kho',
  [planningTool]: 'Lập tuyến',
  dispatch_list_appointment_risks: 'Rủi ro giờ hẹn', dispatch_list_route_handoffs: 'Bàn giao tuyến',
};

function assistantStatusLabel(status?: AssistantStatus) {
  if (status?.stage === 'answering') return 'Đang tổng hợp câu trả lời…';
  if (status?.stage === 'tool_running') {
    if (status.tools.includes(planningTool)) return 'Đang lập tuyến nháp…';
    return status.tools.length === 1 && status.tools[0] === 'dispatch_get_weather_risks'
      ? 'Đang kiểm tra dự báo mưa…' : 'Đang tra cứu dữ liệu…';
  }
  return 'Đang phân tích…';
}

function AssistantProgress({ status }: { status?: AssistantStatus }) {
  const { t } = useLocale();
  const label = assistantStatusLabel(status);
  const Icon = status?.stage === 'answering' ? AlignLeft : status?.stage === 'tool_running' ? Search : Sparkles;

  return (
    <div role="status" className="space-y-2.5 rounded-md border border-blue-100 bg-blue-50/60 px-3 py-2.5 text-sm text-slate-800">
      <div className="flex items-center gap-2.5">
        <Icon className="size-4 shrink-0 text-blue-700" aria-hidden="true" />
        <span key={label} className="min-w-0 font-medium motion-safe:animate-[assistant-stage-in_220ms_ease-out]">{t(label)}</span>
      </div>
      <div aria-hidden="true" className="h-1 overflow-hidden rounded-full bg-blue-100 motion-reduce:hidden">
        <div className="h-full w-1/3 rounded-full bg-blue-600 motion-safe:animate-[assistant-loading-sweep_1.25s_linear_infinite]" />
      </div>
    </div>
  );
}

function AssistantMessageActions({ message, planningId, onPlanning, onOpen }: {
  message: Message;
  planningId: string | undefined;
  onPlanning: (action: PlanningAction) => Promise<void>;
  onOpen: (href: string) => void;
}) {
  const { t, intlLocale } = useLocale();
  if (message.isPlanningReply) return null;
  const actions = message.actions ?? [];
  const actionLinks = new Set(actions.flatMap((action) => action.type === 'NAVIGATE' ? [action.payload.href] : []));
  const routeLinks = message.routes?.map(({ planId, label }) => ({
    href: `/dispatch?plan=${encodeURIComponent(planId)}`,
    label,
  })).filter(({ href }) => !actionLinks.has(href)) ?? [];
  const formatCount = new Intl.NumberFormat(intlLocale);

  if (!actions.length && !routeLinks.length) return null;
  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {actions.map((action) => action.type === 'TRIGGER_PLANNING' ? (
        <Button key={action.id} type="button" size="sm" className="min-h-11 max-w-full cursor-pointer text-left"
          variant={action.variant === 'primary' ? 'default' : 'outline'}
          disabled={!!planningId} isLoading={planningId === action.id} onClick={() => void onPlanning(action)}>
          <Play size={14} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 wrap-break-word">
            {action.label}
            <span className="block text-xs opacity-90 tabular-nums">
              {t('Số đơn đủ điều kiện:')} {formatCount.format(action.payload.order_count)}
            </span>
          </span>
        </Button>
      ) : (
        <Link key={action.id} href={action.payload.href} onNavigate={() => onOpen(action.payload.href)}
          className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-sm border border-slate-200 px-3 py-1.5 text-sm font-medium text-blue-700 transition-colors hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-700">
          {action.label}<ArrowRight size={14} className="shrink-0" aria-hidden="true" />
        </Link>
      ))}
      {routeLinks.map(({ href, label }) => (
        <Link key={href} href={href} onNavigate={() => onOpen(href)}
          className="inline-flex min-h-11 cursor-pointer items-center rounded-md border border-slate-200 px-2 py-1 text-xs font-medium text-blue-700 transition-colors tabular-nums hover:bg-blue-50 focus-visible:outline-2 focus-visible:outline-blue-700">
          {t('Mở tuyến')} {label}
        </Link>
      ))}
    </div>
  );
}

// Adds entities without duplicates, capped at the backend limit.
function mergeAttachments(current: AssistantAttachment[], incoming: AssistantAttachment[]): AssistantAttachment[] {
  const merged = [...current];
  const keys = new Set(current.map(attachmentKey));
  for (const item of incoming) {
    if (merged.length >= MAX_ASSISTANT_ATTACHMENTS) break;
    if (keys.has(attachmentKey(item))) continue;
    keys.add(attachmentKey(item));
    merged.push(item);
  }
  return merged;
}

function renderAssistantText(text: string) {
  return formatIsoDateTimesInText(text).split(/\*\*([^*\n]+)\*\*/g).map((segment, index) =>
    index % 2 ? <strong key={index}>{segment}</strong> : segment);
}

function WorkspaceAssistantSession({ tenantId }: { tenantId: string }) {
  const { t, locale } = useLocale();
  const pathname = usePathname();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<Message[]>([]);
  const [streaming, setStreaming] = useState(false);
  const [planningId, setPlanningId] = useState<string>();
  const [selectedPlan, setSelectedPlan] = useState<string>();
  const [attachments, setAttachments] = useState<AssistantAttachment[]>([]);
  // undefined = automatic (wide once a table arrives); set once the user toggles the width.
  const [widthPreference, setWidthPreference] = useState<'compact' | 'wide'>();
  const dragging = useAssistantDragging();
  const controller = useRef<AbortController | null>(null);
  const planningRequest = useRef<AbortController | null>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const bottom = useRef<HTMLDivElement>(null);

  useEffect(() => () => {
    controller.current?.abort();
    planningRequest.current?.abort();
  }, []);
  useEffect(() => {
    if (open) composer.current?.focus();
  }, [open]);
  useEffect(() => {
    if (open) bottom.current?.scrollIntoView({ block: 'end' });
  }, [messages, open, streaming]);
  useEffect(() => {
    function receivePlan(event: Event) {
      setSelectedPlan((event as CustomEvent<{ planId?: string }>).detail.planId);
    }
    window.addEventListener('swiftroute:assistant-plan', receivePlan);
    return () => window.removeEventListener('swiftroute:assistant-plan', receivePlan);
  }, []);
  const addAttachments = (incoming: AssistantAttachment[]) => {
    setAttachments((current) => {
      const keys = new Set(current.map(attachmentKey));
      const newCount = incoming.filter((item) => !keys.has(attachmentKey(item))).length;
      if (current.length + newCount > MAX_ASSISTANT_ATTACHMENTS) {
        toast.info(tr(locale, 'Tối đa 4 đối tượng đính kèm cùng lúc.', 'Up to 4 items can be attached at once.'));
      }
      return mergeAttachments(current, incoming);
    });
  };

  // One-click "Ask AI" from the map and dispatch panels.
  useEffect(() => {
    function receiveAttach(event: Event) {
      const { items, open: shouldOpen = true, prompt } = (event as CustomEvent<AssistantAttachDetail>).detail;
      setAttachments((current) => {
        const keys = new Set(current.map(attachmentKey));
        const newCount = items.filter((item) => !keys.has(attachmentKey(item))).length;
        if (current.length + newCount > MAX_ASSISTANT_ATTACHMENTS) {
          toast.info(tr(locale, 'Tối đa 4 đối tượng đính kèm cùng lúc.', 'Up to 4 items can be attached at once.'));
        }
        return mergeAttachments(current, items);
      });
      if (prompt) setInput(prompt);
      if (shouldOpen) {
        setOpen(true);
        requestAnimationFrame(() => composer.current?.focus());
      }
    }
    window.addEventListener(ASSISTANT_ATTACH_EVENT, receiveAttach);
    return () => window.removeEventListener(ASSISTANT_ATTACH_EVENT, receiveAttach);
  }, [locale]);

  function attachDropped(items: AssistantAttachment[]) {
    addAttachments(items);
    setOpen(true);
    requestAnimationFrame(() => composer.current?.focus());
  }
  const launcherDrop = useAssistantDropTarget<HTMLButtonElement>(attachDropped, launcher);
  const panelDrop = useAssistantDropTarget<HTMLElement>(attachDropped);

  // Locate a table row on the dispatch map; from other pages, navigate there first.
  function focusOnMap(target: AssistantFocusTarget) {
    if (pathname === '/dispatch') {
      focusEntityOnDispatchMap(target);
    } else {
      stagePendingMapFocus(target);
      const planId = target.plan_id || (target.type === 'route' ? target.id : undefined);
      router.push(planId ? `/dispatch?plan=${encodeURIComponent(planId)}` : '/dispatch');
    }
    // On phones the drawer covers the whole map, so step aside.
    if (window.innerWidth < 640) close();
  }

  function close() {
    setOpen(false);
    launcher.current?.focus();
  }

  function openDispatch(href: string) {
    const planId = new URLSearchParams(href.split('?')[1]).get('plan');
    if (window.location.pathname === '/dispatch' && planId) {
      window.dispatchEvent(new CustomEvent('swiftroute:assistant-open-plan', { detail: { planId } }));
    }
    close();
  }

  function openPlannedRoute(planId: string) {
    const href = `/dispatch?plan=${encodeURIComponent(planId)}`;
    openDispatch(href);
    router.push(href, { scroll: false });
  }

  async function runPlanning(action: PlanningAction) {
    if (planningRequest.current) return;
    const request = new AbortController();
    planningRequest.current = request;
    setPlanningId(action.id);
    try {
      const result = await orderRepository.triggerDispatchPlanning({
        scope: 'DEPOT',
        depotId: action.payload.depot_id,
        tenantId,
        signal: request.signal,
      });
      if (request.signal.aborted) return;
      const planId = reportDispatchPlanning(result, t);
      if (planId) openPlannedRoute(planId);
    } catch (error) {
      if (request.signal.aborted) return;
      toast.error(t(error instanceof ApiError && error.status === 403
        ? 'Bạn không có quyền lập kế hoạch điều phối.'
        : 'Không thể chạy lập kế hoạch. Vui lòng thử lại.'));
    } finally {
      planningRequest.current = null;
      if (!request.signal.aborted) setPlanningId(undefined);
    }
  }

  async function send(question: string, intent?: AssistantIntent) {
    const text = question.trim();
    if (!text || controller.current) return;
    const sentAttachments = intent ? [] : attachments;
    const abort = new AbortController();
    controller.current = abort;
    const history = messages.filter((message) => message.text && !message.error)
      .slice(-8).map(({ role, text }) => ({ role, text: text.slice(0, 4000) }));
    setInput('');
    setAttachments([]);
    setMessages((current) => [...current, { role: 'user', text, attachments: sentAttachments }, { role: 'assistant', text: '' }]);
    setStreaming(true);
    function update(apply: (message: Message) => Message) {
      if (abort.signal.aborted) return;
      setMessages((current) => [...current.slice(0, -1), apply(current[current.length - 1])]);
    }
    const textStream = createAssistantTextStream(
      (delta) => update((message) => ({ ...message, text: message.text + delta })),
      abort.signal,
      window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    );
    let firstRouteId: string | undefined;
    let ranPlanningTool = false;
    let completed = false;
    try {
      const planId = !intent && !sentAttachments.length && pathname === '/dispatch'
        ? selectedPlan ?? new URLSearchParams(window.location.search).get('plan') ?? undefined
        : undefined;
      await assistantRepository.stream({ question: text, history, plan_id: planId, language: locale, intent, attachments: sentAttachments },
        tenantId, abort.signal, (event, payload) => {
          if (event === 'delta') {
            const { text: token } = payload as { text: string };
            textStream.push(token);
          } else if (event === 'context') {
            const routes = payload as AssistantRouteReference[];
            firstRouteId = routes[0]?.planId;
            update((message) => ({ ...message, routes }));
          } else if (event === 'sources') {
            const { tools } = payload as { tools: string[] };
            const isPlanningReply = tools.includes(planningTool);
            ranPlanningTool = isPlanningReply;
            update((message) => ({
              ...message, isPlanningReply,
              sources: tools.flatMap((name) => sourceLabels[name] ? [sourceLabels[name]] : []),
            }));
          } else if (event === 'blocks') {
            update((message) => ({ ...message, blocks: payload as AssistantBlock[] }));
          } else if (event === 'actions') {
            update((message) => ({ ...message, actions: payload as AssistantAction[] }));
          } else if (event === 'status') {
            update((message) => ({ ...message, status: payload as AssistantStatus }));
          } else if (event === 'error') {
            update((message) => ({ ...message, actions: undefined, error: responseError }));
          } else if (event === 'done') {
            completed = true;
          }
        });
    } catch {
      update((message) => ({ ...message, actions: undefined, error: responseError }));
      return;
    } finally {
      await textStream.finish();
      if (controller.current === abort) {
        controller.current = null;
        setStreaming(false);
      }
    }
    if (!abort.signal.aborted && completed && ranPlanningTool && firstRouteId) {
      openPlannedRoute(firstRouteId);
    }
  }

  function stop() {
    controller.current?.abort();
    setMessages((current) => {
      const last = current.at(-1);
      return last?.role === 'assistant' && !last.text ? current.slice(0, -1) : current;
    });
  }

  const attachmentPrompts = buildAttachmentPrompts(attachments, locale);

  // With entities attached, an empty composer falls back to the first smart prompt.
  function submitComposer() {
    if (streaming) return;
    if (input.trim()) void send(input);
    else if (attachmentPrompts[0]) void send(attachmentPrompts[0]);
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submitComposer();
  }

  const hasTable = messages.some((message) => message.blocks?.some((block) => block.type === 'table'));
  const wide = widthPreference ? widthPreference === 'wide' : hasTable;
  const canSubmit = !!input.trim() || attachments.length > 0;

  const suggestions = pathname === '/dispatch' && selectedPlan
    ? ['Phân tích tuyến đang chọn', ...defaultSuggestions.slice(0, 2)]
    : pathname === '/orders' ? [defaultSuggestions[1], defaultSuggestions[0], defaultSuggestions[2]] : defaultSuggestions;

  return (
    <>
      <button ref={launcher} type="button" aria-label={t('Mở trợ lý AI')} aria-expanded={open} aria-controls={open ? 'workspace-assistant' : undefined}
        onClick={() => open ? close() : setOpen(true)} {...launcherDrop.handlers}
        className={cn(
          'inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-sm border bg-white px-2.5 text-sm font-semibold text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700',
          launcherDrop.over ? 'border-teal-600 bg-teal-50' : dragging && !open ? 'border-teal-600' : 'border-slate-200',
        )}>
        <Sparkles size={15} aria-hidden="true" /> AI
        {!open && attachments.length > 0 && (
          <span className="rounded-full bg-teal-700 px-1.5 py-0.5 text-xs leading-none font-semibold text-white tabular-nums">
            {attachments.length}
          </span>
        )}
      </button>
      {!open && dragging && <AssistantDropDock locale={locale} onDropItems={attachDropped} />}
      {open && (
        <aside ref={panelDrop.ref} id="workspace-assistant" aria-labelledby="workspace-assistant-heading"
          onKeyDown={(event) => { if (event.key === 'Escape') close(); }} {...panelDrop.handlers}
          className={cn(
            'fixed inset-0 z-50 flex min-h-0 flex-col border-slate-200 bg-white transition-[width] duration-200 sm:inset-auto sm:right-2 sm:top-16 sm:bottom-2 sm:rounded-xl sm:border sm:shadow-lg',
            wide ? 'sm:w-[44rem] lg:w-[48rem] sm:max-w-[calc(100vw-1.5rem)]' : 'sm:w-[28rem]',
            panelDrop.over && 'ring-2 ring-inset ring-teal-600',
          )}>
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
            <h2 id="workspace-assistant-heading" className="font-semibold text-slate-950">{t('Trợ lý điều phối')}</h2>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setWidthPreference(wide ? 'compact' : 'wide')} aria-pressed={wide}
                aria-label={wide ? tr(locale, 'Thu gọn chiều rộng', 'Compact width') : tr(locale, 'Mở rộng chiều rộng', 'Wide layout')}
                className="hidden size-9 cursor-pointer place-items-center rounded-sm text-slate-600 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-700 sm:grid">
                {wide ? <Minimize2 size={16} aria-hidden="true" /> : <Maximize2 size={16} aria-hidden="true" />}
              </button>
              {messages.length > 0 && (
                <Button size="sm" variant="ghost" className="cursor-pointer" disabled={streaming || !!planningId}
                  onClick={() => { setMessages([]); setWidthPreference(undefined); }}>
                  {t('Cuộc trò chuyện mới')}
                </Button>
              )}
              <button type="button" onClick={close} aria-label={t('Đóng trợ lý AI')}
                className="grid size-9 cursor-pointer place-items-center rounded-sm text-slate-600 transition-colors hover:bg-slate-100 focus-visible:outline-2 focus-visible:outline-blue-700">
                <X size={18} aria-hidden="true" />
              </button>
            </div>
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
            {messages.length === 0 && (
              <div className="space-y-3">
                <p className="text-sm text-slate-600">{t('Tra cứu đơn hàng, tuyến giao, giờ hẹn và dự báo mưa.')}</p>
                <Button type="button" variant="outline" className="min-h-11 w-full cursor-pointer justify-start"
                  onClick={() => void send(t('Tóm tắt ca trực'), 'shift_briefing')}>
                  <Sun size={16} aria-hidden="true" /> {t('Tóm tắt ca trực')}
                </Button>
                {suggestions.map((suggestion) => (
                  <button type="button" key={suggestion} onClick={() => void send(t(suggestion))} className="flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-sm border border-slate-200 px-3 py-2 text-left text-sm text-slate-800 transition-colors hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-blue-700">
                    {t(suggestion)} <ArrowRight className="shrink-0 text-slate-600" size={14} aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
            {messages.map((message, index) => (
              <div key={index} className={message.role === 'user' ? 'ml-6 rounded-xl bg-slate-100 px-3 py-2' : 'pr-2'}>
                {message.role === 'user' && (
                  <AssistantSentChips items={message.attachments ?? []} locale={locale}
                    onReattach={(item) => {
                      addAttachments([item]);
                      composer.current?.focus();
                    }} />
                )}
                {message.text && (
                  <p className="wrap-break-word whitespace-pre-wrap text-sm leading-relaxed text-slate-900">
                    {message.role === 'assistant' ? renderAssistantText(message.text) : message.text}
                  </p>
                )}
                {streaming && index === messages.length - 1 && message.role === 'assistant' &&
                  !message.text && !message.error && <AssistantProgress status={message.status} />}
                {!message.error && !!message.blocks?.length && (
                  <AssistantBlocks blocks={message.blocks} locale={locale} wide={wide} onFocus={focusOnMap} />
                )}
                {message.error && <p role="alert" className="mt-1 text-sm text-rose-800">{t(message.error)}</p>}
                {!!message.sources?.length && <p className="mt-2 text-xs leading-5 text-slate-600">{t('Đã tra cứu:')} {[...new Set(message.sources)].map((source) => t(source)).join(' · ')}</p>}
                {!message.error && !(streaming && index === messages.length - 1) && (
                  <AssistantMessageActions message={message} planningId={planningId}
                    onPlanning={runPlanning} onOpen={openDispatch} />
                )}
              </div>
            ))}
            <div ref={bottom} />
          </div>
          <form onSubmit={submit} className="shrink-0 border-t border-slate-200 p-3">
            <AssistantContextChips items={attachments} locale={locale} onClear={() => setAttachments([])}
              onRemove={(item) => setAttachments((current) => current.filter((entry) => attachmentKey(entry) !== attachmentKey(item)))} />
            <div className="flex items-end gap-2">
              <textarea ref={composer} value={input} onChange={(event) => setInput(event.target.value)} maxLength={2000}
                aria-label={t('Tin nhắn cho trợ lý')} placeholder={t('Hỏi trợ lý điều phối…')} rows={2}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    submitComposer();
                  }
                }}
                className="min-w-0 flex-1 resize-none rounded-sm border border-slate-300 px-3 py-2 text-sm focus:outline-none" />
              {streaming ? (
                <Button type="button" size="sm" variant="outline" className="cursor-pointer" onClick={stop} aria-label={t('Dừng trả lời')}><Square size={14} aria-hidden="true" /></Button>
              ) : (
                <Button type="submit" size="sm" className="cursor-pointer" disabled={!canSubmit} aria-label={t('Gửi tin nhắn')}><Send size={15} aria-hidden="true" /></Button>
              )}
            </div>
            {!streaming && <AssistantPromptPills prompts={attachmentPrompts} onPick={(prompt) => void send(prompt)} />}
            <p className="mt-2 text-xs text-slate-600">{t('Tránh nhập thông tin cá nhân.')}</p>
          </form>
        </aside>
      )}
    </>
  );
}

export function WorkspaceAssistant({ tenantId }: { tenantId: string }) {
  return <WorkspaceAssistantSession key={tenantId} tenantId={tenantId} />;
}
