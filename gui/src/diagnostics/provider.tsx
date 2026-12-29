import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { diagnosticLaunch } from './routes';
import { Typography } from '@/components/commons/Typography';
import { Button } from '@/components/commons/Button';
import { DiagnosticMessage } from './generated/diagnostics_generated';
import { diagnosticLink, diagnosticsPath, type LinkState } from './wire';

type Link = ReturnType<typeof diagnosticLink>;
const Context = createContext<{
  events: EventTarget;
  send: Link['send'];
  ready: boolean;
} | null>(null);

export function DiagnosticProvider({
  children,
  isConnected,
}: {
  children: ReactNode;
  isConnected: boolean;
}) {
  const [events] = useState(() => new EventTarget());
  const link = useRef<Link>();
  const [state, setState] = useState<LinkState>('waiting');
  const [attempt, retry] = useState(0);
  const { usbOnly, host, port } = diagnosticLaunch(window.location.search);

  useEffect(() => {
    setState('waiting');
    if (usbOnly || !isConnected) return;
    let active = true;
    const socket = new WebSocket(`ws://${host}:${port}${diagnosticsPath}`);
    const current = diagnosticLink(socket, events, (next) => {
      if (active) setState(next);
    });
    link.current = current;
    return () => {
      active = false;
      link.current = undefined;
      current.close();
    };
  }, [events, isConnected, usbOnly, host, port, attempt]);

  const send = useCallback<Link['send']>(
    (type, data) => link.current?.send(type, data) ?? false,
    []
  );
  const ready = isConnected && state === 'ready' && !usbOnly;
  if (!usbOnly && !ready) {
    const failed = state === 'incompatible' || state === 'closed';
    return (
      <div className="flex flex-col items-start gap-4 p-5" role="status">
        <Typography
          id={
            failed ? 'diagnostics-link-unavailable' : 'diagnostics-link-waiting'
          }
        />
        {failed && (
          <Button variant="secondary" onClick={() => retry((n) => n + 1)}>
            <Typography id="diagnostics-link-retry" />
          </Button>
        )}
      </div>
    );
  }
  return (
    <Context.Provider value={{ events, send, ready }}>
      {children}
    </Context.Provider>
  );
}

export function useDiagnostics() {
  const context = useContext(Context);
  if (!context) throw new Error('Missing DiagnosticProvider');
  const { events, send, ready } = context;
  function useDiagnosticPacket<T>(
    type: DiagnosticMessage,
    callback: (packet: T) => void
  ) {
    useEffect(() => {
      const receive = (event: Event) =>
        callback((event as CustomEvent<T>).detail);
      events.addEventListener(DiagnosticMessage[type], receive);
      return () => events.removeEventListener(DiagnosticMessage[type], receive);
    }, [type, callback]);
  }
  return { isConnected: ready, sendDiagnostic: send, useDiagnosticPacket };
}
