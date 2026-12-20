import { Check, ChevronDown, Copy, MessageCircle } from 'lucide-react';
import { DropdownMenu as M } from 'radix-ui';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { AI_CHAT_NAMES, AI_CHATS, type AiChat } from '../../../shared/ai-chats.ts';
import { api, useApi, useApiMutation } from '../lib/api.ts';
import { Button, Dialog } from './ui.tsx';

const shortcut = () => (/Mac/.test(navigator.platform) ? '⌘V' : 'Ctrl+V');

/**
 * "Ask ChatGPT ▾": copies the AI report (balances, monthly totals, categories, recurring payments,
 * transactions) and opens the user's chat, where they paste it. The arrow switches chat, which is
 * remembered, or only copies. Before any choice the button just opens the menu. The first time it
 * would leave for a chat, a dialog explains the copy-then-paste step, since the chat opens empty.
 */
export function AskAiButton() {
  const { t } = useTranslation();
  const settings = useApi('settings:get', []);
  const update = useApiMutation('settings:update');
  const chat = settings.data?.aiChat ?? null;
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [intro, setIntro] = useState<AiChat | null>(null);

  const ask = (to: AiChat | null) => {
    // Deferred so the menu finishes closing (and gives focus back) before the dialog takes it.
    if (to && settings.data && !settings.data.aiIntroSeen) setTimeout(() => setIntro(to), 0);
    else void run(to);
  };
  const confirmIntro = () => {
    const to = intro;
    setIntro(null);
    update.mutate([{ aiIntroSeen: true }]);
    if (to) void run(to);
  };

  const run = async (to: AiChat | null) => {
    setBusy(true);
    try {
      const r = await api['data:askAi'](to);
      toast.success(to ? t('askAi.copiedIn', { chat: AI_CHAT_NAMES[to], shortcut: shortcut() }) : t('askAi.copied'), {
        description: t('askAi.copiedBody', { count: r.count }),
        duration: 12_000,
      });
    } catch (e) {
      toast.error(t('askAi.failed'), { description: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };
  const choose = (value: string) => {
    const next = value as AiChat;
    if (next !== chat) update.mutate([{ aiChat: next }]);
    ask(next);
  };

  return (
    <M.Root open={open} onOpenChange={setOpen}>
      <div className="split">
        <button type="button" className="btn" disabled={busy} onClick={() => (chat ? ask(chat) : setOpen(true))} title={chat ? t('askAi.tooltip', { chat: AI_CHAT_NAMES[chat] }) : undefined}>
          {busy ? <span className="spin" aria-hidden="true" /> : <MessageCircle size={16} aria-hidden="true" />}
          {chat ? t('askAi.button', { chat: AI_CHAT_NAMES[chat] }) : t('askAi.buttonNone')}
        </button>
        <M.Trigger asChild>
          <button type="button" className="btn" disabled={busy} aria-label={t('askAi.choose')} title={t('askAi.choose')}>
            <ChevronDown size={16} aria-hidden="true" />
          </button>
        </M.Trigger>
      </div>
      <M.Portal>
        <M.Content className="pop flex min-w-[240px] flex-col gap-0.5 p-1.5" align="end" sideOffset={6}>
          <M.RadioGroup value={chat ?? ''} onValueChange={choose}>
            {AI_CHATS.map((c) => (
              <M.RadioItem key={c} value={c} className="opt justify-between">
                {AI_CHAT_NAMES[c]}
                <M.ItemIndicator><Check size={16} style={{ color: 'var(--accent)' }} aria-hidden="true" /></M.ItemIndicator>
              </M.RadioItem>
            ))}
          </M.RadioGroup>
          <M.Separator className="mx-1 my-1.5 h-px" style={{ background: 'var(--line)' }} />
          <M.Item className="opt justify-between" onSelect={() => void run(null)}>
            {t('askAi.copyOnly')}
            <Copy size={16} className="text-muted" aria-hidden="true" />
          </M.Item>
        </M.Content>
      </M.Portal>
      <Dialog open={!!intro} onOpenChange={(o) => !o && setIntro(null)} title={intro ? t('askAi.button', { chat: AI_CHAT_NAMES[intro] }) : ''} width={460}>
        {intro && (
          <>
            <ol className="m-0 flex list-none flex-col gap-3 p-0">
              {[t('askAi.introStep1'), t('askAi.introStep2', { chat: AI_CHAT_NAMES[intro], shortcut: shortcut() })].map((text, i) => (
                <li key={i} className="flex gap-3 text-sm" style={{ lineHeight: 1.5 }}>
                  <span className="num grid h-6 w-6 flex-none place-items-center rounded-full text-xs font-extrabold" style={{ background: 'color-mix(in srgb, var(--accent) 18%, transparent)', color: 'var(--accent)' }} aria-hidden="true">{i + 1}</span>
                  <span>{text}</span>
                </li>
              ))}
            </ol>
            <div className="flex justify-end gap-2">
              <Button variant="quiet" onClick={() => setIntro(null)}>{t('common.cancel')}</Button>
              <Button variant="primary" onClick={confirmIntro} autoFocus>{t('askAi.introConfirm', { chat: AI_CHAT_NAMES[intro] })}</Button>
            </div>
          </>
        )}
      </Dialog>
    </M.Root>
  );
}
