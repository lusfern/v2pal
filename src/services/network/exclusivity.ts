type TransportKind = 'ech' | 'proxy';

interface TransportController {
  isEnabled: () => boolean;
  disable: () => void;
}

const controllers = new Map<TransportKind, TransportController>();

export function registerExclusiveTransport(
  kind: TransportKind,
  controller: TransportController,
): void {
  controllers.set(kind, controller);
}

/**
 * Disables the mutually exclusive peer transport when activating `kind`.
 * Returns true if the peer transport was active and has been disabled.
 */
export function disablePeerTransport(kind: TransportKind): boolean {
  const peerKind: TransportKind = kind === 'proxy' ? 'ech' : 'proxy';
  const peer = controllers.get(peerKind);
  if (!peer || !peer.isEnabled()) {
    return false;
  }
  peer.disable();
  return true;
}
