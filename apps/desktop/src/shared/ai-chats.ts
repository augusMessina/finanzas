/**
 * The AI chats "Ask …" can open. Each gets the finance report by paste: none of them takes a
 * file or a prompt through a link that works for every user.
 */
export const AI_CHATS = ['chatgpt', 'claude', 'gemini'] as const;
export type AiChat = (typeof AI_CHATS)[number];

/** Product names, the same in every language. */
export const AI_CHAT_NAMES: Record<AiChat, string> = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini' };

/** A new, empty chat in each. */
export const AI_CHAT_URLS: Record<AiChat, string> = {
  chatgpt: 'https://chatgpt.com/',
  claude: 'https://claude.ai/new',
  gemini: 'https://gemini.google.com/app',
};
