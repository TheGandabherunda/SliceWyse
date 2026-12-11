import { finalizeEvent, getPublicKey, nip44 } from 'nostr-tools';

export interface EventDraft {
  kind: number;
  tags: string[][];
  content: string;
  created_at: number;
}

/**
 * Signer for an identity whose secret key lives on this device.
 * Shape matches applesauce's EventSigner (getPublicKey, signEvent, nip44), which Marmot expects.
 */
export class LocalKeySigner {
  private readonly pubkey: string;

  constructor(private readonly secretKey: Uint8Array) {
    this.pubkey = getPublicKey(secretKey);
  }

  getPublicKey(): string {
    return this.pubkey;
  }

  signEvent(draft: EventDraft) {
    return finalizeEvent(draft, this.secretKey);
  }

  readonly nip44 = {
    encrypt: (peer: string, plaintext: string) =>
      nip44.v2.encrypt(plaintext, nip44.v2.utils.getConversationKey(this.secretKey, peer)),
    decrypt: (peer: string, ciphertext: string) =>
      nip44.v2.decrypt(ciphertext, nip44.v2.utils.getConversationKey(this.secretKey, peer)),
  };
}
