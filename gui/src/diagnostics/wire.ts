import { Builder, ByteBuffer } from 'flatbuffers';
import {
  DiagnosticFrame,
  DiagnosticFrameT,
  DiagnosticMessage,
} from './generated/diagnostics_generated.js';

export const diagnosticsPath = '/slime-diagnostics/v1';
export const hello = 'slime-diagnostics/1';
const version = 1;
type Payload = NonNullable<DiagnosticFrameT['message']>;

const requests = new Set([
  DiagnosticMessage.SmolFirmwareReadRequest,
  DiagnosticMessage.SmolRfTestRequest,
  DiagnosticMessage.SmolRfTestStopRequest,
  DiagnosticMessage.SmolRfHistoryRequest,
  DiagnosticMessage.SmolPairRequest,
  DiagnosticMessage.SmolTrackerNameRequest,
  DiagnosticMessage.SmolConsoleRequest,
  DiagnosticMessage.SerialDevicesRequest,
]);

const responses = new Set([
  DiagnosticMessage.SmolFirmwareReadResponse,
  DiagnosticMessage.SmolRfTestResponse,
  DiagnosticMessage.SmolRfHistoryResponse,
  DiagnosticMessage.SmolPairResponse,
  DiagnosticMessage.SmolTrackerNameResponse,
  DiagnosticMessage.SmolConsoleResponse,
  DiagnosticMessage.SerialDevicesResponse,
]);

export function encodeRequest(type: DiagnosticMessage, payload: Payload) {
  if (!requests.has(type)) throw new Error('Not a diagnostic request');
  const builder = new Builder(256);
  const frame = new DiagnosticFrameT(version, type, payload);
  DiagnosticFrame.finishDiagnosticFrameBuffer(builder, frame.pack(builder));
  return builder.asUint8Array();
}

export function decodeResponse(bytes: Uint8Array) {
  if (bytes.length < 12) return null;
  const buffer = new ByteBuffer(bytes);
  if (!DiagnosticFrame.bufferHasIdentifier(buffer)) return null;
  const frame = DiagnosticFrame.getRootAsDiagnosticFrame(buffer);
  if (frame.version() !== version || !responses.has(frame.messageType())) return null;
  const packet = frame.unpack();
  return packet.message ? packet : null;
}

export type LinkState = 'waiting' | 'ready' | 'incompatible' | 'closed';

// Older servers may accept any URL. A successful WebSocket open is not a handshake.
export function diagnosticLink(
  socket: WebSocket,
  events: EventTarget,
  changed: (state: LinkState) => void
) {
  let state: LinkState = 'waiting';
  socket.binaryType = 'arraybuffer';
  const timeout = setTimeout(() => finish('incompatible'), 5000);

  function finish(next: 'closed' | 'incompatible') {
    if (state === 'closed' || state === 'incompatible') return;
    clearTimeout(timeout);
    state = next;
    socket.onmessage = socket.onclose = socket.onerror = null;
    socket.close();
    changed(next);
  }

  socket.onclose = () => finish('closed');
  socket.onerror = () => finish('closed');
  socket.onmessage = ({ data }) => {
    if (state === 'waiting') {
      if (data !== hello) return finish('incompatible');
      clearTimeout(timeout);
      state = 'ready';
      changed(state);
      return;
    }
    if (state !== 'ready') return;
    if (!(data instanceof ArrayBuffer)) return finish('incompatible');
    let frame;
    try {
      frame = decodeResponse(new Uint8Array(data));
    } catch {
      return finish('incompatible');
    }
    if (!frame) return finish('incompatible');
    events.dispatchEvent(
      new CustomEvent(DiagnosticMessage[frame.messageType], { detail: frame.message })
    );
  };
  return {
    send(type: DiagnosticMessage, payload: Payload) {
      if (state !== 'ready' || socket.readyState !== 1) return false;
      socket.send(encodeRequest(type, payload));
      return true;
    },
    close: () => finish('closed'),
  };
}
