// Only the adapter knows the host status enum, device layout and tracker numbering.
type Text = string | Uint8Array | null | undefined;

interface TrackerAccess<Device, Tracker> {
  hardwareId(device: Device): Text;
  sourceSerial(device: Device): Text;
  trackers(device: Device): readonly Tracker[];
  computed(tracker: Tracker): boolean;
  online(tracker: Tracker): boolean;
  hasPose(tracker: Tracker): boolean;
  primary(tracker: Tracker): boolean;
}

// Host IDs are local to one session. Do not attach a delayed source to a reused ID.
export function sourceFor<Source extends { deviceId: number; hardwareId: Text }>(
  id: number | undefined,
  hardwareId: Text,
  sources: readonly Source[]
) {
  if (typeof hardwareId !== 'string' || !hardwareId || id === undefined)
    return undefined;
  return sources.find((s) => s.deviceId === id && s.hardwareId === hardwareId);
}

export function radioAddress(value?: string | Uint8Array | null) {
  const address = typeof value === 'string' ? value.trim() : undefined;
  return /^(?!0{12}$)[0-9a-f]{12}$/i.test(address ?? '')
    ? address?.toUpperCase()
    : undefined;
}

export function trackerState<Device, Tracker>(access: TrackerAccess<Device, Tracker>) {
  function sourceSerial(device: Device) {
    const serial = access.sourceSerial(device);
    return typeof serial === 'string' ? serial.trim().toUpperCase() : undefined;
  }

  function deviceReadout(device: Device) {
    const trackers = access
      .trackers(device)
      .filter((tracker) => !access.computed(tracker));
    const online = trackers.filter(access.online);
    const ready = online.filter(access.hasPose);
    const pose = ready.find(access.primary) ?? ready[0];
    const available = online.length ? online : trackers;
    const tracker = pose ?? available.find(access.primary) ?? available[0];
    return { device, tracker, hasPose: !!pose, online: online.length > 0 };
  }

  function findTrackerReadout(
    devices: readonly Device[],
    usbSerial?: string,
    hardwareId?: string,
    receiverSerial?: string
  ) {
    let match: ReturnType<typeof deviceReadout> | undefined;
    let bestScore = -1;
    for (const device of devices) {
      const source = sourceSerial(device);
      const direct = !!usbSerial && source === usbSerial;
      if (
        !direct &&
        (!hardwareId || radioAddress(access.hardwareId(device)) !== hardwareId)
      )
        continue;

      const readout = deviceReadout(device);
      const preferredSource = direct || (!!receiverSerial && source === receiverSerial);
      const score =
        (readout.hasPose ? 4 : readout.online ? 2 : 0) + Number(preferredSource);
      if (score > bestScore) {
        bestScore = score;
        match = readout;
      }
    }
    return match;
  }

  function findWirelessTrackers(
    devices: readonly Device[],
    receiverSerials: ReadonlySet<string>
  ) {
    const matches = new Map<
      string,
      ReturnType<typeof deviceReadout> & { receiverSerial: string }
    >();
    for (const device of devices) {
      const hardwareId = radioAddress(access.hardwareId(device));
      const receiverSerial = sourceSerial(device);
      if (!hardwareId || !receiverSerial || !receiverSerials.has(receiverSerial))
        continue;

      const readout = deviceReadout(device);
      const current = matches.get(hardwareId);
      if (readout.online && (!current || (!current.hasPose && readout.hasPose))) {
        matches.set(hardwareId, { ...readout, receiverSerial });
      }
    }
    return matches;
  }

  // The receiver's saved addresses determine membership. A matching tracker reporting
  // over USB or through another receiver must not make this receiver appear online.
  function receiverPairings(
    addresses: readonly string[] | undefined,
    receiverSerial: string | undefined,
    wireless: ReturnType<typeof findWirelessTrackers>
  ) {
    if (!addresses) return undefined;
    const source = receiverSerial?.trim().toUpperCase();
    const seen = new Set<string>();
    const rows = addresses.flatMap((address) => {
      const hardwareId = radioAddress(address);
      if (!hardwareId || seen.has(hardwareId)) return [];
      seen.add(hardwareId);
      const readout = wireless.get(hardwareId);
      const live = source && readout?.receiverSerial === source ? readout : undefined;
      return [{ hardwareId, live }];
    });
    // Keep the receiver's slot order within each group, even as RSSI changes.
    rows.sort((a, b) => Number(!!b.live) - Number(!!a.live));
    return {
      rows,
      onlineCount: source ? rows.filter((row) => row.live).length : undefined,
    };
  }

  return { findTrackerReadout, findWirelessTrackers, receiverPairings };
}
