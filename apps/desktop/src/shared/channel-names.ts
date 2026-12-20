/** Plain lists of IPC channel and event names (kept dependency-free for the sandboxed preload). */
export const CHANNEL_NAMES = [
  'app:info', 'settings:get', 'settings:update',
  'secrets:status', 'secrets:setup', 'secrets:test', 'secrets:clear',
  'banks:list', 'connections:list', 'link:start', 'link:complete', 'link:cancel', 'link:pending',
  'sync:now', 'sync:state', 'updates:state', 'updates:check', 'updates:download', 'updates:cancel', 'updates:restart', 'updates:cancelRestart', 'updates:skip', 'syncLog:list', 'accounts:update',
  'overview', 'summary:monthly', 'categories:totals', 'categories:byMonth', 'networth:series',
  'transactions:list', 'transactions:setCategory', 'transactions:suggestRule', 'transactions:categorizeAlways',
  'transactions:setTransfer', 'transactions:setNotes',
  'rules:list', 'rules:create', 'rules:update', 'rules:delete', 'rules:reorder', 'rules:preview', 'rules:reapply',
  'categories:list', 'categories:create', 'categories:update', 'categories:delete',
  'ownIbans:list', 'ownIbans:add', 'ownIbans:remove', 'ownerNames:get', 'ownerNames:set',
  'assets:list', 'assets:create', 'assets:update', 'assets:delete', 'assets:setValue',
  'assets:lookup', 'assets:createInvestment', 'assets:trades', 'assets:addTrade', 'assets:deleteTrade', 'assets:setPrice', 'assets:history',
  'prices:status', 'prices:setKey', 'prices:clearKey', 'prices:refresh',
  'data:import', 'data:openFolder', 'backup:status', 'backup:export', 'transactions:exportCsv', 'data:exportForAi', 'data:askAi',
] as const;

export const EVENT_NAMES = ['sync:state', 'link:completed', 'link:failed', 'data:changed', 'updates:state'] as const;

export type ChannelName = (typeof CHANNEL_NAMES)[number];
export type EventName = (typeof EVENT_NAMES)[number];
