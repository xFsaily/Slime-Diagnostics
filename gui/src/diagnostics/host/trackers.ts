import { useAtomValue } from 'jotai';
import { devicesAtom } from '@/store/app-store';
import { useWebsocketAPI } from '@/hooks/websocket-api';

export { IMUModelPreview } from '@/components/widgets/IMUVisualizerWidget';
export {
  TrackerHardwareReadout,
  TrackerRotationReadout,
} from '@/components/tracker/TrackerReadout';

export function useHostConnected() {
  return useWebsocketAPI().isConnected;
}

export function useHostDevices() {
  return useAtomValue(devicesAtom);
}
