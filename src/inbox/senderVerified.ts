import type { InboxReceipt } from './receipt';

/** Whether the mail a receipt came in was from a verified sender; a file added by hand or a record without the flag counts as verified. */
export function isSenderVerified({ source }: InboxReceipt): boolean {
  return source.mail?.senderVerified !== false;
}
