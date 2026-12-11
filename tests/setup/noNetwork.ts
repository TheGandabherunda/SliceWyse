/**
 * Unit tests must not reach the internet. Some older tests let the v1 relay code open
 * connections to public relays, and Node's built-in WebSocket then recurses on errors
 * inside nostr-tools until the stack overflows, failing the run at random.
 *
 * Here every WebSocket that code creates fails quietly instead (it reports closed and never
 * opens). Tests that need a real relay pass their own WebSocket implementation (see
 * tests/integration/v2-real-relay.test.ts) and are not affected.
 */
class OfflineWebSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readyState = 3;
  binaryType = 'blob';
  bufferedAmount = 0;
  extensions = '';
  protocol = '';
  onopen: ((ev: Event) => void) | null = null;
  onclose: ((ev: Event) => void) | null = null;
  onerror: ((ev: Event) => void) | null = null;
  onmessage: ((ev: MessageEvent) => void) | null = null;

  constructor(readonly url: string) {
    super();
    setTimeout(() => {
      const ev = new Event('close');
      this.onclose?.(ev);
      this.dispatchEvent(ev);
    }, 0);
  }

  send(): void {}
  close(): void {}
}

globalThis.WebSocket = OfflineWebSocket as unknown as typeof WebSocket;
