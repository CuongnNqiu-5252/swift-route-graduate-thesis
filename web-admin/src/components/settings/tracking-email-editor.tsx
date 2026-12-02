'use client';

import { Button } from '@/components/ui/button';
import {
  DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { fieldVariable, type CustomField } from '@/domain/entities/custom-field.entity';
import { useLocale } from '@/i18n/provider';
import { Node } from '@tiptap/core';
import { TableKit } from '@tiptap/extension-table';
import { EditorContent, useEditor, useEditorState } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { Bold, Braces, Italic, List, ListOrdered, Redo2, Table, Undo2 } from 'lucide-react';
import { useEffect, useMemo } from 'react';

const variableLabels = {
  CONTACT_NAME: 'Tên người nhận',
  ORDER_KEY: 'Mã đơn hàng',
  PUBLIC_TRACKING: 'Liên kết theo dõi',
  BUSINESS_NAME: 'Tên doanh nghiệp',
  CONTACT_PHONE: 'Số điện thoại người nhận',
  DELIVERY_ADDRESS: 'Địa chỉ giao',
  SENDER_NAME: 'Tên người gửi',
  PICKUP_ADDRESS: 'Địa chỉ lấy hàng',
  ORDER_CREATED_AT: 'Ngày giờ tạo đơn',
  DELIVERY_WINDOW: 'Khung giờ giao hàng',
  WEIGHT: 'Khối lượng đơn hàng',
} as const;

type Variable = keyof typeof variableLabels;
const variables = Object.keys(variableLabels) as Variable[];
const customVariable = /^CUSTOM_FIELD_[A-F0-9]{32}$/;

function createVariableNode(label: (variable: string) => string) {
  return Node.create({
    name: 'orderVariable',
    group: 'inline',
    inline: true,
    atom: true,
    addAttributes() {
      return { variable: { default: null } };
    },
    parseHTML() {
      return [{
        tag: 'span[data-variable]',
        getAttrs: (element) => {
          const variable = element.getAttribute('data-variable') ?? '';
          return variables.includes(variable as Variable) || customVariable.test(variable) ? { variable } : false;
        },
      }];
    },
    renderHTML({ node }) {
      const variable = node.attrs.variable as string;
      return ['span', { 'data-variable': variable }, label(variable)];
    },
  });
}

export function TrackingEmailEditor({ html, disabled, onChange, fields }: {
  html: string;
  fields: CustomField[];
  disabled: boolean;
  onChange: (html: string) => void;
}) {
  const { t } = useLocale();
  const fieldLabels = useMemo(() => new Map(fields.map((field) => [fieldVariable(field), field.label])), [fields]);
  const variableExtension = useMemo(() => createVariableNode((variable) =>
    fieldLabels.get(variable) ?? (customVariable.test(variable) ? t('Trường tùy chỉnh') : t(variableLabels[variable as Variable]))
  ), [t, fieldLabels]);
  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        code: false,
        codeBlock: false,
        link: { openOnClick: false, autolink: false, linkOnPaste: false },
      }),
      TableKit,
      variableExtension,
    ],
    content: html,
    immediatelyRender: false,
    editable: !disabled,
    editorProps: {
      attributes: {
        id: 'tracking-email-content',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-labelledby': 'tracking-email-content-label',
        class: 'min-h-48 break-words px-4 py-3 text-sm leading-6 text-slate-900 outline-none '
          + '[&_p+p]:mt-3 [&_ul]:list-disc [&_ol]:list-decimal [&_li]:ml-5 '
          + '[&_h2]:text-lg [&_h2]:font-semibold [&_h3]:font-semibold '
          + '[&_blockquote]:border-l [&_blockquote]:border-slate-300 [&_blockquote]:pl-3 '
          + '[&_table]:w-full [&_table]:border-collapse [&_td]:border [&_th]:border [&_td]:border-slate-300 [&_th]:border-slate-300 '
          + '[&_td]:px-2 [&_td]:py-1 [&_th]:px-2 [&_th]:py-1 [&_th]:bg-slate-100 [&_th]:text-left '
          + '[&_.selectedCell]:bg-blue-50 '
          + '[&_a]:text-blue-700 [&_a]:underline [&_[data-variable]]:rounded-sm [&_[data-variable]]:bg-blue-50 '
          + '[&_[data-variable]]:px-1.5 [&_[data-variable]]:py-0.5 [&_[data-variable]]:font-medium '
          + '[&_[data-variable]]:text-blue-800 [&_.ProseMirror-selectednode]:outline-2 '
          + '[&_.ProseMirror-selectednode]:outline-blue-600',
      },
    },
    onUpdate: ({ editor: current }) => onChange(current.getHTML()),
  });
  useEffect(() => { editor?.setEditable(!disabled, false); }, [editor, disabled]);

  const formats = useEditorState({
    editor,
    selector: ({ editor: current }) => ({
      bold: current?.isActive('bold') ?? false,
      italic: current?.isActive('italic') ?? false,
      bulletList: current?.isActive('bulletList') ?? false,
      orderedList: current?.isActive('orderedList') ?? false,
      table: current?.isActive('table') ?? false,
      undo: current?.can().undo() ?? false,
      redo: current?.can().redo() ?? false,
    }),
  });

  return (
    <div className="overflow-hidden rounded-sm border border-slate-300 bg-white focus-within:border-blue-600">
      <div role="group" aria-label={t('Định dạng nội dung email')} className="flex flex-wrap gap-1 border-b border-slate-200 bg-slate-50 p-1.5">
        <Button type="button" size="sm" variant="ghost" className="min-h-10 min-w-10 px-2.5"
          disabled={disabled || !formats?.undo} aria-label={t('Hoàn tác')} title={t('Hoàn tác')}
          onClick={() => editor?.chain().focus().undo().run()}>
          <Undo2 size={16} aria-hidden="true" />
        </Button>
        <Button type="button" size="sm" variant="ghost" className="min-h-10 min-w-10 px-2.5"
          disabled={disabled || !formats?.redo} aria-label={t('Làm lại')} title={t('Làm lại')}
          onClick={() => editor?.chain().focus().redo().run()}>
          <Redo2 size={16} aria-hidden="true" />
        </Button>
        {([
          { key: 'bold', label: 'In đậm', icon: Bold, run: () => editor?.chain().focus().toggleBold().run() },
          { key: 'italic', label: 'In nghiêng', icon: Italic, run: () => editor?.chain().focus().toggleItalic().run() },
          { key: 'bulletList', label: 'Danh sách gạch đầu dòng', icon: List, run: () => editor?.chain().focus().toggleBulletList().run() },
          { key: 'orderedList', label: 'Danh sách đánh số', icon: ListOrdered, run: () => editor?.chain().focus().toggleOrderedList().run() },
        ] as const).map(({ key, label, icon: Icon, run }) => (
          <Button key={key} type="button" size="sm" variant={formats?.[key] ? 'outline' : 'ghost'}
            className="min-h-10 min-w-10 px-2.5" disabled={!editor || disabled} aria-pressed={formats?.[key] ?? false}
            aria-label={t(label)} title={t(label)} onClick={run}>
            <Icon size={16} aria-hidden="true" />
          </Button>
        ))}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="sm" variant="outline" className="min-h-10" disabled={!editor || disabled}>
              <Table size={16} aria-hidden="true" />{t('Bảng')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuItem disabled={formats?.table}
              onSelect={() => editor?.chain().focus().insertTable({ rows: 3, cols: 2, withHeaderRow: true }).run()}>
              {t('Chèn bảng')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {[
              { label: 'Thêm hàng', run: () => editor?.chain().focus().addRowAfter().run() },
              { label: 'Thêm cột', run: () => editor?.chain().focus().addColumnAfter().run() },
              { label: 'Xóa hàng', run: () => editor?.chain().focus().deleteRow().run() },
              { label: 'Xóa cột', run: () => editor?.chain().focus().deleteColumn().run() },
              { label: 'Xóa bảng', run: () => editor?.chain().focus().deleteTable().run() },
            ].map(({ label, run }) => (
              <DropdownMenuItem key={label} disabled={!formats?.table} onSelect={() => run()}>
                {t(label)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button type="button" size="sm" variant="outline" className="min-h-10" disabled={!editor || disabled}>
              <Braces size={16} aria-hidden="true" />{t('Chèn biến')}
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
            {fields.some((field) => field.active) && <DropdownMenuLabel>{t('Trường tùy chỉnh')}</DropdownMenuLabel>}
            {fields.filter((field) => field.active).map((field) => (
              <DropdownMenuItem key={field.id}
                onSelect={() => editor?.chain().focus().insertContent({
                  type: 'orderVariable', attrs: { variable: fieldVariable(field) },
                }).run()}>
                {field.label}
              </DropdownMenuItem>
            ))}
            {fields.some((field) => field.active) && <DropdownMenuSeparator />}
            {variables.map((variable) => (
              <DropdownMenuItem key={variable}
                onSelect={() => editor?.chain().focus().insertContent({ type: 'orderVariable', attrs: { variable } }).run()}>
                {t(variableLabels[variable])}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <EditorContent editor={editor} className="overflow-x-auto" />
    </div>
  );
}
