import { useLocalization } from '@fluent/react';
import { useAtom } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/commons/Button';
import { Typography } from '@/components/commons/Typography';
import { ConsolePanel, MultiSerial, useSerialWorkspace } from './MultiSerial';
import type { ConsoleDevice } from './serial-workspace';
import {
  useHostConnected,
  useHostDevices,
  IMUModelPreview,
  TrackerHardwareReadout,
  TrackerRotationReadout,
} from '@/diagnostics/host/trackers';
import { DiagnosticProvider, useDiagnostics } from '@/diagnostics/provider';
import { useLocaleConfig } from '@/i18n/config';
import { diagnosticLaunch } from '@/diagnostics/routes';
import {
  firmwareImuModel,
  isRfTestFirmware,
  magnetometerInfo,
  parseFirmwareReadout,
  trackerCardProduct,
  type FirmwareInfo,
} from '@/diagnostics/firmware-info';
import { FirmwareReadout, type MagnetometerStatus } from './FirmwareReadout';
import { DualBoardRfTest } from './DualBoardRfTest';
import { TestDebugBoundary } from './TestDebugBoundary';
import { diagnostic, firmwareFields } from './diagnostic-log';
import { PairReceiverDialog, type PairDevice } from './PairReceiverDialog';
import { TestDebugTrackers } from '@/diagnostics/host/TestDebugTrackers';
import { ReceiverTrackers } from './ReceiverTrackers';
import { SmolDeviceNameDialog } from './SmolDeviceNameDialog';
import { Uf2FlashDialog, type Uf2FlashTarget } from './Uf2FlashDialog';
import { useUsbPoseSetting } from '@/diagnostics/host/use-usb-pose-setting';
import type { UsbScan } from '@/diagnostics/desktop-api';
import { getUsbResult } from '@/diagnostics/client';
import {
  attachHidSources,
  findTrackerReadout,
  findWirelessTrackers,
  isTrackerOnline,
  radioAddress,
  receiverPairings,
} from '@/diagnostics/host/tracker-connection';
import {
  DiagnosticMessage,
  type HidSourceT,
  SerialDevicesRequestT,
  SerialDevicesResponseT,
  SerialDeviceT,
  SerialDeviceType,
  SmolFirmwareReadRequestT,
  SmolFirmwareReadResponseT,
  SmolMagnetometerAction,
  SmolMagnetometerResult,
  SmolTrackerNameRequestT,
  type SmolTrackerNameResponseT,
} from '@/diagnostics/generated/diagnostics_generated';
import {
  type DeviceInfoRow,
  hiddenWindowsProperties,
  DeviceInfoRows,
} from './DeviceInfoRows';
import {
  deviceGroups,
  deviceCardRows,
  asText,
  deviceCardInfo,
  type DeviceCard,
  selectionKey,
  isSmolReceiverCard,
  deviceNameKey,
  deviceAlias,
  currentPairing,
  trackerNames,
  wirelessReadings,
  type TrackerReceiverStatus,
} from './device-cards';
import { HidDeviceReadout } from '@/diagnostics/host/HidDeviceReadout';
import { DeviceCardGroup } from './DeviceCards';

interface FirmwareResult {
  port: string;
  fields: FirmwareInfo | null;
  attachmentKey: string;
  portBusy?: boolean;
}

type AutomaticFirmwareRead = FirmwareResult | 'reading';

interface PairingSnapshot {
  deviceAddress?: string;
  receiverAddress?: string;
  receiverSerial?: string;
}

const pairingSnapshotsAtom = atomWithStorage<Record<string, PairingSnapshot>>(
  'beginner-usb-pairing-snapshots',
  {}
);

async function readDeviceFirmware(port: string): Promise<FirmwareInfo | null> {
  try {
    return await getUsbResult<FirmwareInfo | null>(port);
  } catch {
    // A detected USB port can still be busy or have unresponsive firmware.
  }
  return null;
}

export function DiagnosticsPage() {
  const connected = useHostConnected();
  return (
    <TestDebugBoundary area="page">
      <DiagnosticProvider isConnected={connected}>
        <DiagnosticsContent />
      </DiagnosticProvider>
    </TestDebugBoundary>
  );
}

function DiagnosticsContent() {
  const { l10n } = useLocalization();
  const { currentLocales } = useLocaleConfig();
  const usbArrivalFormat = new Intl.DateTimeFormat(currentLocales, {
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const { isConnected, sendDiagnostic, useDiagnosticPacket } = useDiagnostics();
  const devices = useHostDevices();
  const [sources, setSources] = useState<HidSourceT[]>([]);
  const hidDevices = useMemo(
    () => attachHidSources(devices, sources),
    [devices, sources]
  );
  const [pairingSnapshots, setPairingSnapshots] = useAtom(pairingSnapshotsAtom);
  const [serialDevices, setSerialDevices] = useState<SerialDeviceT[] | null>(
    null
  );
  const [scan, setScan] = useState<
    (UsbScan & { unlistedPorts: string[] }) | null
  >(null);
  const [scanFailed, setScanFailed] = useState(false);
  const [firmware, setFirmware] = useState<FirmwareResult | null>(null);
  const [recentRead, setRecentRead] = useState<FirmwareResult | null>(null);
  useEffect(() => {
    if (!firmware?.fields) return;
    setRecentRead(firmware);
    const timer = window.setTimeout(() => setRecentRead(null), 3000);
    return () => window.clearTimeout(timer);
  }, [firmware]);
  const [automaticReads, setAutomaticReads] = useState<
    Map<string, AutomaticFirmwareRead>
  >(() => new Map());
  const presentAttachments = useRef(new Set<string>());
  const [magnetometerUpdate, setMagnetometerUpdate] = useState<{
    attachmentKey: string;
    status: MagnetometerStatus;
  } | null>(null);
  const pendingFirmwareRead = useRef<{
    requestId: number;
    port: string;
    attachmentKey: string;
    usbSerial?: string;
    automatic: boolean;
    magnetometerEnabled?: boolean;
    requiresAttachment: boolean;
    timer: number;
  } | null>(null);
  const [selectedDeviceKey, setSelectedDeviceKey] = useState<string | null>(
    null
  );
  const [busy, setBusy] = useState(false);
  const [flashTarget, setFlashTarget] = useState<Uf2FlashTarget | null>(null);
  const [pairTarget, setPairTarget] = useState<PairDevice | null>(null);
  const [rfDialogOpen, setRfDialogOpen] = useState(false);
  const [nameTarget, setNameTarget] = useState<{
    hardwareId: string;
    receiver: boolean;
    defaultName: string;
    customName?: string;
  } | null>(null);
  const [savedDeviceNames, setSavedDeviceNames] = useState<
    Map<string, string | undefined>
  >(() => new Map());
  const requestedDeviceNames = useRef(new Set<string>());
  const previousLiveNames = useRef(new Map<string, string>());

  const updateSavedDeviceName = useCallback(
    (
      hardwareId: string,
      name: string | undefined,
      receiver: boolean,
      initial = false
    ) => {
      const key = deviceNameKey(hardwareId, receiver);
      const value = name?.trim() || undefined;
      setSavedDeviceNames((names) => {
        if (names.has(key) && (initial || names.get(key) === value))
          return names;
        return new Map(names).set(key, value);
      });
    },
    []
  );

  useDiagnosticPacket<SmolTrackerNameResponseT>(
    DiagnosticMessage.SmolTrackerNameResponse,
    ({ requestId, hardwareId, name, success, receiver }) => {
      if (requestId === 0 && success && typeof hardwareId === 'string') {
        updateSavedDeviceName(hardwareId, asText(name), receiver, true);
      }
    }
  );

  const ports = [...(scan?.ports ?? []), ...(scan?.receiverPorts ?? [])];
  const { usbOnly } = diagnosticLaunch(window.location.search);
  // Follow global tracker renames and retain the last confirmed name when
  // the wireless stream stops. Never use the COM port or the receiver slot.
  useEffect(() => {
    if (!isConnected || usbOnly) {
      previousLiveNames.current.clear();
      setSavedDeviceNames((names) => (names.size ? new Map() : names));
      return;
    }
    for (const device of hidDevices) {
      const id = radioAddress(device.hardwareInfo?.hardwareIdentifier);
      if (!id || !device.hidSource?.hidSourceSerial) continue;
      const tracker = device.trackers.find(
        (t) =>
          t.trackerId?.trackerNum === 0 &&
          !t.info?.isComputed &&
          isTrackerOnline(t)
      );
      if (!tracker?.info) continue;
      const name = asText(tracker.info.customName)?.trim();
      if (previousLiveNames.current.get(id) === name) continue;
      if (name) previousLiveNames.current.set(id, name);
      else previousLiveNames.current.delete(id);
      updateSavedDeviceName(id, name, false);
    }
  }, [hidDevices, isConnected, usbOnly, updateSavedDeviceName]);
  const usbPoseEnabled = useUsbPoseSetting(isConnected && !usbOnly);
  const observed = useRef<{ usbOnly: boolean; connected: boolean }>();
  useEffect(() => {
    const previous = observed.current;
    if (previous?.usbOnly !== usbOnly) {
      diagnostic('page.opened', {
        mode: usbOnly ? 'usb' : 'full',
        version: __VERSION_TAG__,
      });
    }
    if (!usbOnly && previous?.connected !== isConnected)
      diagnostic('server.connection', {
        status: isConnected ? 'connected' : 'disconnected',
      });
    observed.current = { usbOnly, connected: isConnected };
  }, [isConnected, usbOnly]);

  const rememberPairing = useCallback(
    (
      serial: string | undefined,
      fields: FirmwareInfo | null,
      receiver?: PairDevice
    ) => {
      if (!serial || !fields) return;
      const key = serial.toUpperCase();
      const deviceAddress = radioAddress(fields.deviceAddress);
      const receiverAddress = radioAddress(fields.receiverAddress);
      if (isRfTestFirmware(fields)) {
        setPairingSnapshots((current) => ({
          ...current,
          [key]: {
            deviceAddress: deviceAddress ?? current[key]?.deviceAddress,
          },
        }));
        return;
      }
      if (!deviceAddress) return;
      setPairingSnapshots((current) => ({
        ...current,
        ...(receiver && receiverAddress
          ? {
              [receiver.serial.toUpperCase()]: {
                deviceAddress: receiverAddress,
              },
            }
          : {}),
        [key]: {
          deviceAddress,
          receiverAddress:
            receiverAddress ??
            (fields.receiverAddress?.toLowerCase() === 'none' ? '' : undefined),
          receiverSerial:
            receiver?.serial ??
            (receiverAddress &&
            receiverAddress === current[key]?.receiverAddress
              ? current[key]?.receiverSerial
              : undefined),
        },
      }));
    },
    [setPairingSnapshots]
  );

  const finishFirmwareRead = useCallback(
    (
      requestId: number,
      fields: FirmwareInfo | null,
      portBusy = false,
      timedOut = false,
      magResult = SmolMagnetometerResult.NONE
    ) => {
      const pending = pendingFirmwareRead.current;
      if (!pending || pending.requestId !== requestId) return;
      window.clearTimeout(pending.timer);
      pendingFirmwareRead.current = null;
      const { port, attachmentKey, magnetometerEnabled } = pending;
      diagnostic('firmware.result', {
        requestId,
        port,
        serial: pending.usbSerial,
        automatic: pending.automatic,
        status: timedOut
          ? 'timeout'
          : portBusy
            ? 'busy'
            : fields
              ? 'read'
              : 'no_info',
        ...firmwareFields(fields),
      });
      const result = { port, attachmentKey, fields, portBusy };
      if (
        !pending.requiresAttachment ||
        presentAttachments.current.has(attachmentKey)
      ) {
        if (pending.automatic || fields) {
          setAutomaticReads((current) =>
            new Map(current).set(attachmentKey, result)
          );
        }
        if (magnetometerEnabled !== undefined) {
          const verified =
            magResult === SmolMagnetometerResult.VERIFIED &&
            magnetometerInfo(fields?.magnetometer)?.enabled ===
              magnetometerEnabled;
          setMagnetometerUpdate({
            attachmentKey,
            status: portBusy
              ? 'busy'
              : verified
                ? 'verified'
                : magResult === SmolMagnetometerResult.UNSUPPORTED
                  ? 'unsupported'
                  : 'unconfirmed',
          });
          // Retain the previous snapshot on a timeout and mark it as unconfirmed.
          if (fields)
            setFirmware((current) =>
              current?.attachmentKey === attachmentKey ? result : current
            );
        } else if (!pending.automatic) setFirmware(result);
        rememberPairing(pending.usbSerial, fields);
      } else if (pending.automatic) {
        setAutomaticReads((current) => new Map(current));
      }
      if (!pending.automatic) setBusy(false);
    },
    [rememberPairing]
  );

  const requestFirmware = useCallback(
    (device: DeviceCard, automatic: boolean, magnetometerEnabled?: boolean) => {
      const {
        attachmentKey,
        com: port,
        usbSerialNumber,
        usbArrivedAt,
      } = device;
      const changingMag = magnetometerEnabled !== undefined;
      const bindAttachment = automatic || changingMag;
      if (
        !port ||
        pendingFirmwareRead.current ||
        (bindAttachment && !usbSerialNumber) ||
        (changingMag &&
          (automatic || !presentAttachments.current.has(attachmentKey)))
      )
        return;
      const [requestId] = crypto.getRandomValues(new Uint32Array(1));
      const timer = window.setTimeout(
        () => finishFirmwareRead(requestId, null, false, true),
        changingMag ? 15000 : 8000
      );
      pendingFirmwareRead.current = {
        requestId,
        port,
        attachmentKey,
        usbSerial: usbSerialNumber,
        automatic,
        magnetometerEnabled,
        timer,
        requiresAttachment:
          bindAttachment || presentAttachments.current.has(attachmentKey),
      };
      if (automatic) {
        setAutomaticReads((current) =>
          new Map(current).set(attachmentKey, 'reading')
        );
      } else {
        setBusy(true);
        if (changingMag) {
          setMagnetometerUpdate({
            attachmentKey,
            status: magnetometerEnabled ? 'enabling' : 'disabling',
          });
        } else {
          setMagnetometerUpdate((last) =>
            last?.attachmentKey === attachmentKey ? null : last
          );
          setFirmware(null);
        }
      }
      sendDiagnostic(
        DiagnosticMessage.SmolFirmwareReadRequest,
        new SmolFirmwareReadRequestT(
          requestId,
          port,
          bindAttachment ? (usbSerialNumber ?? null) : null,
          bindAttachment ? (usbArrivedAt ?? null) : null,
          false,
          false,
          !changingMag
            ? SmolMagnetometerAction.READ_ONLY
            : magnetometerEnabled
              ? SmolMagnetometerAction.ENABLE
              : SmolMagnetometerAction.DISABLE
        )
      );
    },
    [finishFirmwareRead, sendDiagnostic]
  );

  useDiagnosticPacket<SmolFirmwareReadResponseT>(
    DiagnosticMessage.SmolFirmwareReadResponse,
    ({ requestId, rawOutput, portBusy, magnetometerResult }) => {
      finishFirmwareRead(
        requestId,
        typeof rawOutput === 'string' ? parseFirmwareReadout(rawOutput) : null,
        portBusy,
        false,
        magnetometerResult
      );
    }
  );

  useEffect(() => {
    return () => {
      if (pendingFirmwareRead.current) {
        window.clearTimeout(pendingFirmwareRead.current.timer);
        pendingFirmwareRead.current = null;
      }
    };
  }, []);

  useDiagnosticPacket<SerialDevicesResponseT>(
    DiagnosticMessage.SerialDevicesResponse,
    ({ devices, sources: currentSources }) => {
      setSources(currentSources);
      setSerialDevices(devices);
      const cards = devices.map(deviceCardInfo);
      const nativeKeys = new Set(cards.map((device) => device.key));
      const attachments = new Set(cards.map((device) => device.attachmentKey));
      presentAttachments.current = attachments;
      setMagnetometerUpdate((last) =>
        last && attachments.has(last.attachmentKey) ? last : null
      );
      setAutomaticReads((current) => {
        const presentReads = [...current].filter(([key]) =>
          attachments.has(key)
        );
        return presentReads.length === current.size
          ? current
          : new Map(presentReads);
      });
      setScan((previous) => {
        if (!previous) return null;
        const unlistedPorts = previous.unlistedPorts.filter(
          (port) => !nativeKeys.has(port)
        );
        return unlistedPorts.length === previous.unlistedPorts.length
          ? previous
          : { ...previous, unlistedPorts };
      });
      const present = new Set([...nativeKeys, ...(scan?.unlistedPorts ?? [])]);
      setSelectedDeviceKey((key) =>
        key && (key.startsWith('tracker:') || present.has(key)) ? key : null
      );
      setFirmware((result) =>
        result &&
        !attachments.has(result.attachmentKey) &&
        !scan?.unlistedPorts.includes(result.port)
          ? null
          : result
      );
    }
  );

  useEffect(() => {
    if (!isConnected) {
      setSerialDevices(null);
      return;
    }
    const requestDevices = () =>
      sendDiagnostic(
        DiagnosticMessage.SerialDevicesRequest,
        new SerialDevicesRequestT()
      );
    requestDevices();
    const timer = window.setInterval(requestDevices, 3000);
    return () => window.clearInterval(timer);
  }, [isConnected, sendDiagnostic]);

  const nativeCards = useMemo(
    () => (isConnected ? serialDevices?.map(deviceCardInfo) : undefined),
    [isConnected, serialDevices]
  );
  const rfBoards = useMemo(
    () =>
      (nativeCards ?? []).flatMap((device) => {
        if (device.type !== SerialDeviceType.HID_TRACKER || !device.com)
          return [];
        const read = automaticReads.get(device.attachmentKey);
        const fields = read === 'reading' ? undefined : read?.fields;
        return [
          {
            port: device.com,
            serial: device.usbSerialNumber,
            testFirmware: fields?.firmware
              ? isRfTestFirmware(fields)
              : undefined,
          },
        ];
      }),
    [nativeCards, automaticReads]
  );
  const flashDevices = useMemo(
    () =>
      (nativeCards ?? []).flatMap((device): Uf2FlashTarget[] =>
        ((device.type === SerialDeviceType.HID_TRACKER &&
          device.usbId === '1209:7692') ||
          isSmolReceiverCard(device)) &&
        device.com &&
        device.usbSerialNumber
          ? [
              {
                port: device.com,
                receiver: isSmolReceiverCard(device),
                serial: device.usbSerialNumber,
                arrivedAt: device.usbArrivedAt,
                attachmentKey: device.attachmentKey,
              },
            ]
          : []
      ),
    [nativeCards]
  );
  useEffect(() => {
    if (
      usbOnly ||
      busy ||
      rfDialogOpen ||
      flashTarget ||
      pairTarget ||
      pendingFirmwareRead.current
    )
      return;
    const next = nativeCards?.find(
      (device) =>
        device.com &&
        device.usbSerialNumber &&
        (device.usbId === '1209:7692' || device.usbId === '1209:7690') &&
        !automaticReads.has(device.attachmentKey) &&
        firmware?.attachmentKey !== device.attachmentKey
    );
    if (next) requestFirmware(next, true);
  }, [
    usbOnly,
    busy,
    rfDialogOpen,
    flashTarget,
    pairTarget,
    nativeCards,
    automaticReads,
    firmware,
    requestFirmware,
  ]);
  const automaticallyReadingPort = nativeCards?.find(
    (device) => automaticReads.get(device.attachmentKey) === 'reading'
  )?.com;
  const hardwareIdsBySerial = new Map<string, string>();
  for (const [serial, snapshot] of Object.entries(pairingSnapshots)) {
    const address = radioAddress(snapshot.deviceAddress);
    if (address) hardwareIdsBySerial.set(serial.toUpperCase(), address);
  }
  for (const snapshot of Object.values(pairingSnapshots)) {
    const serial = snapshot.receiverSerial?.toUpperCase();
    const address = radioAddress(snapshot.receiverAddress);
    if (serial && address && !hardwareIdsBySerial.has(serial)) {
      hardwareIdsBySerial.set(serial, address);
    }
  }
  const directTrackerSerials = new Set(
    nativeCards?.flatMap((device) =>
      device.type === SerialDeviceType.HID_TRACKER && device.usbSerialNumber
        ? [device.usbSerialNumber.toUpperCase()]
        : []
    )
  );
  for (const live of hidDevices) {
    const serial = asText(live.hidSource?.hidSourceSerial)?.toUpperCase();
    const address = radioAddress(asText(live.hardwareInfo?.hardwareIdentifier));
    if (serial && address && directTrackerSerials.has(serial)) {
      hardwareIdsBySerial.set(serial, address);
    }
  }
  const directTrackerHardwareIds = new Set(
    [...directTrackerSerials].flatMap((serial) => {
      const hardwareId = hardwareIdsBySerial.get(serial);
      return hardwareId ? [hardwareId] : [];
    })
  );
  const receiverSerials = new Set(
    nativeCards?.flatMap((device) =>
      device.type === SerialDeviceType.HID_RECEIVER && device.usbSerialNumber
        ? [device.usbSerialNumber.toUpperCase()]
        : []
    )
  );
  const receiverSerialsByAddress = new Map<string, string>();
  for (const snapshot of Object.values(pairingSnapshots)) {
    if (!snapshot.receiverSerial) continue;
    const serial = snapshot.receiverSerial.toUpperCase();
    receiverSerials.add(serial);
    if (snapshot.receiverAddress) {
      receiverSerialsByAddress.set(snapshot.receiverAddress, serial);
    }
  }
  for (const receiver of nativeCards ?? []) {
    const serial = receiver.usbSerialNumber?.toUpperCase();
    if (!isSmolReceiverCard(receiver) || !receiver.com || !serial) continue;
    const address = hardwareIdsBySerial.get(serial);
    if (address) receiverSerialsByAddress.set(address, serial);
  }
  for (const serial of directTrackerSerials) receiverSerials.delete(serial);
  const wirelessReadouts = findWirelessTrackers(
    isConnected && !usbOnly ? hidDevices : [],
    receiverSerials
  );
  const fallbackPorts = isConnected ? (scan?.unlistedPorts ?? []) : ports;
  const wiredDevices: DeviceCard[] | undefined =
    nativeCards || scan
      ? [
          ...(nativeCards ?? []),
          ...fallbackPorts
            .filter(
              (port) => !nativeCards?.some((device) => device.com === port)
            )
            .map((port) =>
              deviceCardInfo(
                new SerialDeviceT(
                  port,
                  port,
                  scan?.receiverPorts?.includes(port)
                    ? SerialDeviceType.HID_RECEIVER
                    : SerialDeviceType.HID_TRACKER
                )
              )
            ),
        ].map((device) => {
          // A USB serial can survive reflashing. Use the last successful read
          // for this attachment even if a later manual read timed out.
          const lastRead = automaticReads.get(device.attachmentKey);
          const read =
            firmware?.attachmentKey === device.attachmentKey
              ? firmware
              : lastRead;
          const firmwareStatus =
            read === 'reading'
              ? 'diagnostics_usb-auto-reading'
              : read?.portBusy
                ? 'diagnostics_usb-auto-busy'
                : read?.fields
                  ? 'diagnostics_usb-firmware-id-unavailable'
                  : read
                    ? 'diagnostics_usb-auto-no-reply'
                    : undefined;
          const serial = device.usbSerialNumber?.toUpperCase();
          const hardwareId = serial
            ? hardwareIdsBySerial.get(serial)
            : undefined;
          const isTracker = device.type === SerialDeviceType.HID_TRACKER;
          const isReceiver = isSmolReceiverCard(device);
          const product = isTracker
            ? trackerCardProduct(
                lastRead === 'reading' ? undefined : lastRead?.fields,
                device.usbProductName
              )
            : undefined;
          const saved = serial ? pairingSnapshots[serial] : undefined;
          const wireless = hardwareId
            ? wirelessReadouts.get(hardwareId)
            : undefined;
          // The collapsed card and its expanded preview must follow the same sensor,
          // including USB-powered trackers that send poses through a receiver.
          const readout =
            isTracker && isConnected && !usbOnly && !product?.rfTest
              ? findTrackerReadout(
                  hidDevices,
                  serial,
                  hardwareId,
                  wireless?.receiverSerial ??
                    saved?.receiverSerial?.toUpperCase() ??
                    (saved?.receiverAddress
                      ? receiverSerialsByAddress.get(saved.receiverAddress)
                      : undefined)
                )
              : undefined;
          // Reflashing keeps the board identity. Do not apply its tracker alias
          // or generate a Tracker XXXXX label while it runs the RF test.
          const names = product?.fixedName
            ? { defaultTrackerName: product.name, fixedName: true }
            : product
              ? trackerNames(
                  savedDeviceNames,
                  hardwareId,
                  readout?.tracker?.info,
                  product.name
                )
              : {
                  customName: isReceiver
                    ? deviceAlias(savedDeviceNames, hardwareId, true)
                    : undefined,
                };
          return {
            ...device,
            hardwareId,
            rfTest: product?.rfTest,
            firmwareStatus,
            readout,
            pairings:
              device.type === SerialDeviceType.HID_RECEIVER &&
              read !== 'reading'
                ? receiverPairings(
                    read?.fields?.pairedDevices,
                    isConnected && !usbOnly
                      ? device.usbSerialNumber
                      : undefined,
                    wirelessReadouts
                  )
                : undefined,
            ...names,
          };
        })
      : undefined;
  const receiversBySerial = new Map(
    (wiredDevices ?? []).flatMap((device) =>
      device.type === SerialDeviceType.HID_RECEIVER && device.usbSerialNumber
        ? [[device.usbSerialNumber.toUpperCase(), device] as const]
        : []
    )
  );
  const wirelessDevices = [...wirelessReadouts].flatMap(
    ([hardwareId, readout]): DeviceCard[] => {
      if (directTrackerHardwareIds.has(hardwareId)) return [];
      const names = trackerNames(
        savedDeviceNames,
        hardwareId,
        readout.tracker?.info
      );
      const key = `wireless:${hardwareId}`;
      return [
        {
          key,
          attachmentKey: key,
          title: names.defaultTrackerName ?? hardwareId,
          ...names,
          type: SerialDeviceType.HID_TRACKER,
          hardwareId,
          readout,
          wireless: wirelessReadings(readout.device.hardwareStatus),
        },
      ];
    }
  );
  const connectedDevices = wirelessDevices.length
    ? [...(wiredDevices ?? []), ...wirelessDevices]
    : wiredDevices;
  const deviceNameKeys = (connectedDevices ?? [])
    .flatMap((device) => {
      if (device.fixedName) return [];
      const keys =
        device.pairings?.rows.map(({ hardwareId }) =>
          deviceNameKey(hardwareId, false)
        ) ?? [];
      if (
        device.type === SerialDeviceType.HID_TRACKER &&
        device.usbSerialNumber
      ) {
        const receiverId = radioAddress(
          pairingSnapshots[device.usbSerialNumber.toUpperCase()]
            ?.receiverAddress
        );
        if (receiverId) keys.push(deviceNameKey(receiverId, true));
      }
      if (
        device.hardwareId &&
        (device.type === SerialDeviceType.HID_TRACKER ||
          isSmolReceiverCard(device))
      ) {
        keys.push(deviceNameKey(device.hardwareId, isSmolReceiverCard(device)));
      }
      return keys;
    })
    .join(' ');
  useEffect(() => {
    if (!isConnected || usbOnly) {
      requestedDeviceNames.current.clear();
      return;
    }
    for (const key of deviceNameKeys.split(' ')) {
      const [kind, hardwareId] = key.split(':');
      if (!hardwareId || requestedDeviceNames.current.has(key)) continue;
      requestedDeviceNames.current.add(key);
      sendDiagnostic(
        DiagnosticMessage.SmolTrackerNameRequest,
        new SmolTrackerNameRequestT(0, hardwareId, null, kind === 'receiver')
      );
    }
  }, [isConnected, usbOnly, deviceNameKeys, sendDiagnostic]);
  const selectedDevice = connectedDevices?.find(
    (device) =>
      device.key === selectedDeviceKey ||
      selectionKey(device) === selectedDeviceKey
  );
  const pairReceivers = (connectedDevices ?? []).flatMap((device) =>
    device.type === SerialDeviceType.HID_RECEIVER &&
    device.usbId === '1209:7690' &&
    device.com &&
    device.usbSerialNumber
      ? [
          {
            port: device.com,
            serial: device.usbSerialNumber,
            hardwareId: device.hardwareId,
            customName: device.customName,
          },
        ]
      : []
  );
  const pairSerial = pairTarget?.serial.toUpperCase();
  const pairHardwareId = pairSerial
    ? (hardwareIdsBySerial.get(pairSerial) ?? pairTarget?.hardwareId)
    : undefined;
  const pairSource = pairHardwareId
    ? wirelessReadouts.get(pairHardwareId)?.receiverSerial
    : undefined;
  // Pending devices and RF boards precede the confirmed unpaired row.
  const pendingReceiver: TrackerReceiverStatus = {
    groupKey: 'unknown',
    groupOrder: 0,
    connected: false,
  };
  const trackerReceiverStatus = (device: DeviceCard): TrackerReceiverStatus => {
    if (device.rfTest) return pendingReceiver;
    const serial = device.usbSerialNumber?.toUpperCase();
    const saved = serial ? pairingSnapshots[serial] : undefined;
    const source = device.hardwareId
      ? wirelessReadouts.get(device.hardwareId)?.receiverSerial
      : undefined;
    if (source) {
      const hardwareId = hardwareIdsBySerial.get(source);
      const receiverCard = receiversBySerial.get(source);
      const receiverCustomName =
        receiverCard?.customName ??
        deviceAlias(savedDeviceNames, hardwareId, true);
      const receiver =
        receiverCustomName ?? hardwareId ?? receiverCard?.com ?? source;
      return {
        groupKey: hardwareId
          ? `receiver:${hardwareId}`
          : `receiver-usb:${source}`,
        groupOrder: 2,
        receiverCustomName,
        receiverHardwareId: hardwareId,
        label: l10n.getString('diagnostics_pair-card-connected', { receiver }),
        receiverName: receiver,
        connected: true,
      };
    }
    if (saved?.receiverAddress) {
      const receiverCustomName = deviceAlias(
        savedDeviceNames,
        saved.receiverAddress,
        true
      );
      return {
        groupKey: `receiver:${saved.receiverAddress}`,
        groupOrder: 2,
        receiverCustomName,
        receiverHardwareId: saved.receiverAddress,
        label: l10n.getString('diagnostics_pair-card-saved', {
          receiver: receiverCustomName ?? saved.receiverAddress,
        }),
        connected: false,
      };
    }
    if (saved?.receiverAddress === '') {
      return {
        groupKey: 'unpaired',
        groupOrder: 1,
        label: l10n.getString('diagnostics_pair-card-unpaired'),
        connected: false,
      };
    }
    return {
      ...pendingReceiver,
      label: l10n.getString('diagnostics_pair-card-unknown'),
    };
  };
  const receiverStatuses = new Map(
    connectedDevices
      ?.filter((device) => device.type === SerialDeviceType.HID_TRACKER)
      .map((device) => [device.key, trackerReceiverStatus(device)] as const)
  );
  const cardGroups = deviceGroups.map((group) => {
    const cards =
      connectedDevices?.filter((device) => device.type === group.type) ?? [];
    return {
      group,
      count: cards.length,
      rows: deviceCardRows(cards, receiverStatuses),
    };
  });
  const trackerRows = cardGroups.find(
    ({ group }) => group.type === SerialDeviceType.HID_TRACKER
  )?.rows;
  const isTracker = selectedDevice?.type === SerialDeviceType.HID_TRACKER;
  const rfTest = isTracker && !!selectedDevice.rfTest;
  const showTracker = isTracker && !rfTest;
  const poseSerial = selectedDevice?.usbSerialNumber?.toUpperCase();
  const posePairing = poseSerial ? pairingSnapshots[poseSerial] : undefined;
  const trackerReadout = showTracker ? selectedDevice.readout : undefined;
  const live = trackerReadout?.online ? trackerReadout : undefined;
  const poseTracker = live?.hasPose ? live.tracker : undefined;
  const poseWaitingLabel =
    !isConnected || usbOnly
      ? 'diagnostics_usb-pose-server'
      : posePairing?.receiverAddress === ''
        ? 'diagnostics_usb-pose-unpaired'
        : !selectedDevice?.hardwareId
          ? 'diagnostics_usb-pose-identify'
          : 'diagnostics_usb-pose-waiting';
  const isSmolReceiver =
    selectedDevice?.type === SerialDeviceType.HID_RECEIVER &&
    (!selectedDevice.usbId || selectedDevice.usbId === '1209:7690');
  const selectedFirmwarePort =
    isTracker || isSmolReceiver ? selectedDevice?.com : undefined;

  const consoleDevices = (wiredDevices ?? []).flatMap((d): ConsoleDevice[] => {
    if (
      !d.com ||
      !nativeCards?.some((device) => device.attachmentKey === d.attachmentKey)
    )
      return [];
    const receiver = d.type === SerialDeviceType.HID_RECEIVER;
    return [
      {
        key: d.attachmentKey,
        port: d.com,
        serial: d.usbSerialNumber,
        arrival: d.usbArrivedAt,
        name:
          d.customName ||
          d.defaultTrackerName ||
          (receiver
            ? l10n.getString('diagnostics_usb-device-receiver')
            : d.usbProductName ||
              d.description ||
              l10n.getString('diagnostics_usb-device-tracker')),
        hardwareId: d.hardwareId,
        receiver,
      },
    ];
  });
  const hub = useSerialWorkspace(
    consoleDevices,
    !!(flashTarget || pairTarget || rfDialogOpen || automaticallyReadingPort)
  );
  const consoleTarget = consoleDevices.find(
    (d) => d.key === selectedDevice?.attachmentKey
  );
  const activeSerial = hub.sessions.find(
    (s) => s.target.key === selectedDevice?.attachmentKey
  );
  const consoleProps = {
    hub,
    devices: consoleDevices,
    canFlash: (device: ConsoleDevice) =>
      !usbOnly && flashDevices.some((d) => d.attachmentKey === device.key),
    flash: (device: ConsoleDevice) => {
      const target = flashDevices.find((d) => d.attachmentKey === device.key);
      if (target) setFlashTarget(target);
    },
  };
  const toggleCard = (device: DeviceCard) => {
    if (activeSerial && !activeSerial.pinned) hub.remove(activeSerial);
    setSelectedDeviceKey(
      selectedDevice?.key === device.key ? null : selectionKey(device)
    );
  };

  const checkUsb = async () => {
    diagnostic('usb.scan');
    setBusy(true);
    setScanFailed(false);
    try {
      const found = await getUsbResult<UsbScan>();
      diagnostic('usb.scan_result', {
        status: 'ok',
        ports: found.ports.length,
        receivers: found.receiverPorts?.length,
        drives: found.drives.length,
      });
      setScan({
        ...found,
        unlistedPorts: [...found.ports, ...(found.receiverPorts ?? [])].filter(
          (port) => !nativeCards?.some((device) => device.com === port)
        ),
      });
    } catch {
      diagnostic('usb.scan_result', { status: 'failed' });
      setScanFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const checkPort = async (device: DeviceCard) => {
    const { com: port, attachmentKey, usbSerialNumber } = device;
    if (!port) return;
    if (isConnected && !usbOnly) {
      requestFirmware(device, false);
      return;
    }
    setBusy(true);
    setFirmware(null);
    diagnostic('firmware.usb_check', { port });
    try {
      const fields = await readDeviceFirmware(port);
      diagnostic('firmware.result', {
        port,
        status: fields ? 'read' : 'no_info',
        ...firmwareFields(fields),
      });
      setFirmware({ port, fields, attachmentKey });
      if (fields) {
        setAutomaticReads((current) =>
          new Map(current).set(attachmentKey, { port, fields, attachmentKey })
        );
      }
      rememberPairing(usbSerialNumber, fields);
    } catch {
      diagnostic('firmware.result', { port, status: 'failed' });
      setFirmware({ port, fields: null, attachmentKey });
    } finally {
      setBusy(false);
    }
  };

  const automaticRead = selectedDevice
    ? automaticReads.get(selectedDevice.attachmentKey)
    : undefined;
  const activeFirmware =
    firmware?.attachmentKey === selectedDevice?.attachmentKey
      ? firmware
      : automaticRead === 'reading'
        ? null
        : automaticRead;
  const fields = activeFirmware?.fields;
  const serialImu = showTracker ? firmwareImuModel(fields) : undefined;
  const reportedFirmware = live?.device.hardwareInfo;
  const firmwareBuildDate =
    fields?.buildTime?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ??
    asText(reportedFirmware?.firmwareDate);
  const firmwareVersion =
    fields?.firmware?.match(/\bv?(\d+\.\d+\.\d+(?:[-+][\w.+-]+)?)/i)?.[1] ??
    asText(reportedFirmware?.firmwareVersion);
  const firmwareRows: DeviceInfoRow[] =
    isTracker || isSmolReceiver
      ? [
          ['diagnostics_usb-firmware-build-date', firmwareBuildDate],
          ['diagnostics_usb-firmware-version', firmwareVersion],
        ]
      : [];
  const selectedFlashDevice = flashDevices.find(
    (device) => device.attachmentKey === selectedDevice?.attachmentKey
  );
  const openFlash =
    selectedFlashDevice &&
    (() => {
      setFlashTarget({
        ...selectedFlashDevice,
        firmwareTarget: fields?.target,
      });
    });
  const driverStatus =
    (selectedDevice?.usbDriverProblem ?? -1) > 0
      ? l10n.getString('diagnostics_usb-usb-driver-problem')
      : undefined;

  const readLabel = activeFirmware
    ? 'diagnostics_usb-reread-firmware'
    : isSmolReceiver
      ? 'diagnostics_usb-read-receiver-details'
      : 'diagnostics_usb-read-firmware';
  const readHint = l10n.getString('diagnostics_usb-read-hint');
  const scanLabel = l10n.getString('diagnostics_usb-scan-with-uf2');
  const emptyScan = !!scan && !ports.length && !scan.drives.length;

  const deviceDetails = selectedDevice && (
    <div
      id="diagnostics-device-details"
      className="flex w-[54rem] max-w-full flex-col gap-4 rounded-lg bg-background-80 p-4"
    >
      {selectedFirmwarePort && (
        <div className="flex flex-col items-start gap-3 border-b border-background-60 pb-3">
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              disabled={busy || !!automaticallyReadingPort}
              onClick={() => void checkPort(selectedDevice)}
              title={readHint}
              aria-description={readHint}
              id={readLabel}
            />
            {isConnected && consoleTarget && (
              <Button
                variant="secondary"
                disabled={
                  (busy || automaticallyReadingPort === selectedFirmwarePort) &&
                  !activeSerial
                }
                aria-expanded={!!activeSerial}
                aria-controls={
                  activeSerial ? 'diagnostics-serial-console' : undefined
                }
                onClick={() =>
                  activeSerial
                    ? hub.remove(activeSerial)
                    : hub.open(consoleTarget, false)
                }
                id={
                  activeSerial
                    ? 'diagnostics_usb-close-serial'
                    : 'diagnostics_usb-open-serial'
                }
              />
            )}
            {!usbOnly && openFlash && (
              <Button
                variant="secondary"
                disabled={busy || !!automaticallyReadingPort}
                onClick={openFlash}
                id="diagnostics_uf2-open"
              />
            )}
            {isConnected &&
              showTracker &&
              !usbOnly &&
              selectedDevice.usbSerialNumber && (
                <Button
                  variant="secondary"
                  disabled={busy || !!automaticallyReadingPort}
                  onClick={() => {
                    if (selectedDevice.usbSerialNumber) {
                      setPairTarget({
                        port: selectedFirmwarePort,
                        serial: selectedDevice.usbSerialNumber,
                        hardwareId: selectedDevice.hardwareId,
                      });
                    }
                  }}
                  id="diagnostics_pair-title"
                />
              )}
          </div>
          {activeSerial && (
            <section
              id="diagnostics-serial-console"
              className="w-full min-w-0"
              aria-label={l10n.getString('settings-serial-target', {
                port: activeSerial.target.port,
              })}
            >
              <ConsolePanel
                key={activeSerial.id}
                {...consoleProps}
                s={activeSerial}
                inline
              />
            </section>
          )}
          {automaticRead === 'reading' && (
            <Typography color="secondary" id="diagnostics_usb-auto-reading" />
          )}
          {activeFirmware && (!fields || activeFirmware === recentRead) && (
            <>
              <Typography
                bold
                color={fields ? 'text-status-success' : 'text-status-warning'}
                id={
                  fields
                    ? 'diagnostics_usb-ready'
                    : activeFirmware.portBusy
                      ? 'diagnostics_usb-auto-busy'
                      : 'diagnostics_usb-no-reply'
                }
                vars={{ port: activeFirmware.port }}
              />
              {!fields && (
                <Typography
                  color="secondary"
                  id="diagnostics_usb-no-reply-next"
                />
              )}
            </>
          )}
        </div>
      )}
      {selectedDevice.type === SerialDeviceType.HID_RECEIVER && (
        <ReceiverTrackers
          pairings={selectedDevice.pairings}
          pending={
            automaticRead === 'reading' ||
            (!activeFirmware &&
              !!selectedDevice.usbSerialNumber &&
              isConnected &&
              !usbOnly)
          }
          getCustomName={(id, liveName) =>
            deviceAlias(savedDeviceNames, id, false, asText(liveName))
          }
        />
      )}
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-[4_1_18rem] flex-col gap-4">
          <div className="flex min-w-0 flex-col gap-3">
            <Typography
              bold
              id={
                selectedDevice.wireless
                  ? 'diagnostics_usb-wireless-connection'
                  : 'diagnostics_usb-windows-device-info'
              }
            />
            <DeviceInfoRows
              rows={[
                [
                  'diagnostics_usb-usb-product-name',
                  selectedDevice.usbProductName,
                ],
                [
                  'tracker-infos-hardware_identifier',
                  selectedDevice.hardwareId ??
                    (selectedDevice.type === SerialDeviceType.ESP_TRACKER
                      ? undefined
                      : l10n.getString(
                          selectedDevice.firmwareStatus ??
                            'diagnostics_usb-card-hardware-id-pending'
                        )),
                ],
                [
                  'diagnostics_usb-usb-arrival',
                  selectedDevice.usbArrival === undefined
                    ? undefined
                    : usbArrivalFormat.format(selectedDevice.usbArrival),
                ],
                ['diagnostics_usb-usb-driver-status', driverStatus],
                ['tracker-infos-imu', live ? undefined : serialImu],
                ...(selectedDevice.wireless
                  ? [
                      [
                        'diagnostics_usb-wireless-receiver',
                        receiverStatuses.get(selectedDevice.key)?.receiverName,
                      ] as const,
                    ]
                  : []),
                ...firmwareRows,
                ...(selectedDevice.windowsProperties ?? []).flatMap(
                  (property): DeviceInfoRow[] => {
                    const name = asText(property.name);
                    return name && !hiddenWindowsProperties.has(name)
                      ? [
                          [
                            'diagnostics_usb-pnp-' + name,
                            asText(property.value),
                          ],
                        ]
                      : [];
                  }
                ),
              ]}
            />
          </div>
          {showTracker && (
            <section className="flex min-w-0 flex-col gap-2 rounded-lg bg-background-70 p-3">
              <Typography bold id="diagnostics_usb-pose-title" />
              {poseTracker ? (
                <IMUModelPreview tracker={poseTracker} />
              ) : (
                <Typography color="secondary" id={poseWaitingLabel} />
              )}
            </section>
          )}
        </div>
        {live && (
          <div className="flex min-w-0 flex-[6_1_20rem] flex-col gap-3">
            <section className="flex min-w-0 flex-col gap-2 rounded-lg bg-background-70 p-3 empty:hidden">
              <TrackerHardwareReadout
                heading={
                  <Typography bold id="diagnostics_usb-tracker-live-info" />
                }
                device={live.device}
                tracker={live.tracker}
                imuFallback={serialImu}
                availableOnly
              />
            </section>
            {poseTracker && (
              <section className="flex min-w-0 flex-col gap-2 rounded-lg bg-background-70 p-3">
                <Typography bold id="widget-imu_visualizer" />
                <TrackerRotationReadout tracker={poseTracker} availableOnly />
              </section>
            )}
          </div>
        )}
      </div>
      {(fields || selectedDevice.usbSerialNumber || selectedDevice.usbId) && (
        <FirmwareReadout
          key={selectedDevice.attachmentKey}
          fields={fields ?? undefined}
          isReceiver={isSmolReceiver}
          hardwareId={selectedDevice.hardwareId}
          rfTest={rfTest}
          onSetMagnetometer={
            showTracker &&
            !usbOnly &&
            isConnected &&
            consoleTarget?.serial &&
            selectedDevice.usbId === '1209:7692'
              ? (enabled) => requestFirmware(selectedDevice, false, enabled)
              : undefined
          }
          disabled={busy || !!automaticallyReadingPort}
          magnetometerStatus={
            magnetometerUpdate?.attachmentKey === selectedDevice.attachmentKey
              ? magnetometerUpdate.status
              : undefined
          }
          usbSerialNumber={selectedDevice.usbSerialNumber}
          usbId={selectedDevice.usbId}
        />
      )}
      {selectedDevice.type === SerialDeviceType.HID_RECEIVER && (
        <HidDeviceReadout
          devices={hidDevices}
          serial={selectedDevice.usbSerialNumber}
          names={savedDeviceNames}
        />
      )}
    </div>
  );

  return (
    <div className="flex w-full min-w-0 flex-col gap-5 px-4 pb-6 pt-2">
      {nameTarget && (
        <SmolDeviceNameDialog
          {...nameTarget}
          onSaved={updateSavedDeviceName}
          onClose={() => setNameTarget(null)}
        />
      )}
      {flashTarget && (
        <Uf2FlashDialog
          target={flashTarget}
          devices={flashDevices}
          onReadback={(device, fields) => {
            const result = {
              port: device.port,
              attachmentKey: device.attachmentKey,
              fields,
            };
            setFirmware(result);
            setAutomaticReads((current) =>
              new Map(current).set(device.attachmentKey, result)
            );
            rememberPairing(device.serial, fields);
          }}
          onClose={() => setFlashTarget(null)}
        />
      )}
      {pairTarget && (
        <PairReceiverDialog
          tracker={{
            ...pairTarget,
            customName: connectedDevices?.find(
              (device) =>
                device.type === SerialDeviceType.HID_TRACKER &&
                device.usbSerialNumber === pairTarget.serial
            )?.customName,
            hardwareId: pairHardwareId,
          }}
          current={currentPairing(
            pairSerial
              ? pairingSnapshots[pairSerial]?.receiverAddress
              : undefined,
            pairSource,
            pairReceivers,
            savedDeviceNames,
            pairSource ? hardwareIdsBySerial.get(pairSource) : undefined
          )}
          receivers={pairReceivers}
          onReadback={(device, fields, receiver) => {
            const attached = nativeCards?.find(
              (card) =>
                card.com === device.port &&
                card.usbSerialNumber?.toUpperCase() ===
                  device.serial.toUpperCase()
            );
            if (attached) {
              rememberPairing(device.serial, fields, receiver);
              const result = {
                port: device.port,
                attachmentKey: attached.attachmentKey,
                fields,
              };
              setFirmware(result);
              setAutomaticReads((current) =>
                new Map(current).set(attached.attachmentKey, result)
              );
            }
          }}
          onClose={() => setPairTarget(null)}
        />
      )}
      <header className="flex w-full max-w-5xl flex-wrap items-center gap-3">
        <Typography variant="main-title" id="diagnostics_usb-nav" />
        {!usbOnly && (
          <div className="flex min-w-0 items-center gap-2">
            <span
              role="status"
              className={
                usbPoseEnabled
                  ? 'rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-semibold text-emerald-300'
                  : 'rounded-full bg-background-60 px-2.5 py-1 text-xs font-medium text-background-20'
              }
            >
              {l10n.getString(
                usbPoseEnabled === undefined
                  ? 'diagnostics_usb-usb-pose-unknown'
                  : usbPoseEnabled
                    ? 'diagnostics_usb-usb-pose-enabled'
                    : 'diagnostics_usb-usb-pose-disabled'
              )}
            </span>
            <Button
              variant="secondary"
              rounded
              className="shrink-0"
              onClick={() => void checkUsb()}
              disabled={busy}
              aria-label={scanLabel}
              title={scanLabel}
            >
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M20 10a8 8 0 1 0-1 6M20 4v6h-6" />
              </svg>
            </Button>
          </div>
        )}
      </header>
      <section className="flex w-full max-w-5xl flex-col gap-4 rounded-2xl bg-background-70 p-5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {usbOnly ? (
            <Button
              variant="primary"
              onClick={() => void checkUsb()}
              disabled={busy}
            >
              {scanLabel}
            </Button>
          ) : (
            <>
              <DualBoardRfTest
                readingPort={automaticallyReadingPort}
                consoleState={(port) =>
                  hub.sessions.find(
                    (s) =>
                      s.target.port === port &&
                      consoleDevices.some((d) => d.key === s.target.key)
                  )?.state
                }
                onOpenChange={setRfDialogOpen}
                boards={rfBoards}
              />
              {isConnected && (
                <MultiSerial
                  {...consoleProps}
                  reading={automaticallyReadingPort}
                  hidden={!!flashTarget}
                />
              )}
            </>
          )}
        </div>
        <div className="flex flex-col gap-2 empty:hidden" aria-live="polite">
          {connectedDevices?.length ? (
            cardGroups.map(({ group, count, rows }) => {
              if (!count) return null;
              const selectedInGroup =
                selectedDevice?.type === group.type
                  ? selectedDevice.key
                  : undefined;
              return (
                <DeviceCardGroup
                  key={group.type}
                  group={group}
                  count={count}
                  rows={rows}
                  selectedKey={selectedInGroup}
                  onSelect={toggleCard}
                  onRename={
                    isConnected && !usbOnly
                      ? (device) => {
                          if (device.hardwareId) {
                            setNameTarget({
                              hardwareId: device.hardwareId,
                              receiver: isSmolReceiverCard(device),
                              defaultName:
                                device.defaultTrackerName ?? device.hardwareId,
                              customName: device.customName,
                            });
                          }
                        }
                      : undefined
                  }
                  receiverStatuses={receiverStatuses}
                  details={selectedInGroup ? deviceDetails : null}
                />
              );
            })
          ) : !scanFailed && !scan?.drives.length && !busy && !emptyScan ? (
            <div className="flex flex-col gap-1">
              {!usbOnly && isConnected && (
                <Typography
                  bold
                  id={
                    connectedDevices
                      ? 'diagnostics_usb-no-devices'
                      : 'diagnostics_usb-listing-devices'
                  }
                />
              )}
              <Typography
                color="secondary"
                id={
                  usbOnly
                    ? 'diagnostics_usb-instruction'
                    : 'diagnostics_usb-device-instruction'
                }
              />
            </div>
          ) : null}
          {busy &&
            magnetometerUpdate?.status !== 'enabling' &&
            magnetometerUpdate?.status !== 'disabling' && (
              <Typography id="diagnostics_usb-scanning" />
            )}
        </div>
        <div className="flex flex-col gap-3 empty:hidden" aria-live="polite">
          {Boolean(scan?.drives.length) && scan && (
            <div className="rounded-lg bg-background-60 p-3">
              <Typography
                bold
                id="diagnostics_usb-uf2"
                vars={{ drives: scan.drives.join(', ') }}
              />
              <Typography color="secondary" id="diagnostics_usb-uf2-next" />
              {scan.driveInfo?.map((drive) => (
                <div
                  key={drive.root}
                  className="mt-3 border-t border-background-40 pt-2"
                >
                  <Typography bold>{drive.root}</Typography>
                  <DeviceInfoRows
                    rows={[
                      ['diagnostics_usb-uf2-label', drive.label],
                      ['diagnostics_usb-uf2-info', drive.info],
                    ]}
                  />
                </div>
              ))}
            </div>
          )}
          {scanFailed && <Typography id="diagnostics_usb-scan-error" />}
          {emptyScan && !scanFailed && !busy && !wiredDevices?.length && (
            <div>
              <Typography bold id="diagnostics_usb-no-port" />
              <Typography color="secondary" id="diagnostics_usb-no-port-next" />
            </div>
          )}
        </div>
      </section>
      {!usbOnly && (
        <TestDebugTrackers
          devices={hidDevices}
          cards={trackerRows?.flatMap((row) => row.devices) ?? []}
          savedDeviceNames={savedDeviceNames}
          usbSerials={directTrackerSerials}
          usbHardwareIds={directTrackerHardwareIds}
        />
      )}
    </div>
  );
}
