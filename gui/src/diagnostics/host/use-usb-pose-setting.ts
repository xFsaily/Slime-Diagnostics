import { useEffect, useRef, useState } from 'react';
import { RpcMessage, SettingsRequestT, type SettingsResponseT } from 'solarxr-protocol';
import { useWebsocketAPI } from '@/hooks/websocket-api';

export function useUsbPoseSetting(available: boolean) {
  const { sendRPCPacket, useRPCPacket } = useWebsocketAPI();
  const [enabled, setEnabled] = useState<boolean>();
  const sendRef = useRef(sendRPCPacket);

  useRPCPacket<SettingsResponseT>(RpcMessage.SettingsResponse, ({ hidSettings }) => {
    if (!available || !hidSettings) return;
    setEnabled(hidSettings.trackersOverHid);
  });

  useEffect(() => {
    sendRef.current = sendRPCPacket;
  }, [sendRPCPacket]);

  useEffect(() => {
    if (available) sendRef.current(RpcMessage.SettingsRequest, new SettingsRequestT());
    else setEnabled(undefined);
  }, [available]);

  return available ? enabled : undefined;
}
