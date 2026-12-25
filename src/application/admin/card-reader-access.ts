import type { AdminDeps } from './deps.ts';

export type CardReaderUnavailable = { readonly code: 'CARD_READER_UNAVAILABLE' };
export type KeyRefused = { readonly code: 'KEY_REFUSED' };
export type KeyCheckFailed = { readonly code: 'KEY_CHECK_FAILED'; readonly message: string };

export type CardReaderDeps = Pick<AdminDeps, 'cardReader' | 'log' | 'clock' | 'settings'>;
