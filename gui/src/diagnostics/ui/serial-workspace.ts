export type ConsoleDevice = {
  port: string;
  serial?: string;
  arrival?: string;
  hardwareId?: string;
  name: string;
  receiver: boolean;
  key: string;
};

export type LogLine = { time: number; number: number; port: string; text: string };
export type Session = {
  target: ConsoleDevice;
  id: number;
  state: string;
  pinned: boolean;
  reconnect: boolean;
  sawRemoval?: boolean;
  paused: boolean;
  lines: LogLine[];
  size: number;
  dropped: number;
  started: number;
  draft: string;
};

export const live = (session: Session) =>
  ['opening', 'open', 'suspended'].includes(session.state);

export function timestamp(ms: number) {
  const time = new Date(ms);
  return (
    [time.getHours(), time.getMinutes(), time.getSeconds()]
      .map((n) => String(n).padStart(2, '0'))
      .join(':') +
    '.' +
    String(time.getMilliseconds()).padStart(3, '0')
  );
}

export function timeline(sessions: Session[]) {
  return sessions
    .flatMap((s) => s.lines)
    .sort((a, b) => a.time - b.time || a.number - b.number);
}

export function exportText(sessions: Session[]) {
  return [
    ...sessions.map((s) =>
      [
        s.target.port,
        s.target.name,
        s.target.hardwareId,
        s.dropped ? 'dropped=' + s.dropped : undefined,
      ]
        .filter(Boolean)
        .join('  ')
    ),
    ...timeline(sessions).map(
      (line) => timestamp(line.time) + '  [' + line.port + ']  ' + line.text
    ),
  ].join('\r\n');
}

export class SerialWorkspace {
  sessions: Session[] = [];
  private sequence = 0;
  private id = Math.floor(Math.random() * 0xffffff00);

  private readonly transmit: (s: Session, action: string, command?: string) => void;
  private readonly changed: () => void;
  private readonly label: (state: string) => string;

  constructor(
    transmit: SerialWorkspace['transmit'],
    changed: () => void,
    label: (state: string) => string
  ) {
    this.transmit = transmit;
    this.changed = changed;
    this.label = label;
  }

  open(target: ConsoleDevice, pinned: boolean, existing?: Session) {
    if (this.sessions.some((s) => live(s) && s.target.port === target.port)) return;
    const s: Session = existing ?? {
      target,
      pinned,
      id: 0,
      state: '',
      reconnect: false,
      paused: false,
      lines: [],
      size: 0,
      dropped: 0,
      draft: '',
      started: 0,
    };
    s.target = target;
    s.id = this.id = (this.id + 1) >>> 0 || 1;
    s.state = 'opening';
    s.sawRemoval = false;
    s.started = Date.now();
    s.draft = '';
    if (!existing) this.sessions.push(s);
    this.transmit(s, 'open');
    this.changed();
    return s;
  }

  private append(s: Session, text: string, time: number) {
    for (const row of text.replace(/\r\n?/g, '\n').split('\n')) {
      if (!row) continue;
      s.lines.push({ port: s.target.port, time, text: row, number: ++this.sequence });
      s.size += row.length;
    }
    // Bound both short-line bursts and long unterminated messages.
    let drop = 0;
    while (s.lines.length - drop > 5000 || s.size > 524288) {
      s.size -= s.lines[drop++].text.length;
    }
    if (drop) {
      s.lines.splice(0, drop);
      s.dropped += drop;
    }
  }

  receive(id: number, port: string, state: string, text: string, time: number) {
    const s = this.sessions.find((x) => x.id === id && x.target.port === port);
    if (!s || !live(s)) return;
    if (state === 'data') {
      this.append(s, text, time);
      return;
    }
    if (state !== 'invalid' && state !== 'blocked') s.state = state;
    if (state === 'dfu') s.reconnect = false;
    this.append(s, '· ' + this.label(state === 'suspended' ? text : state), time);
    this.changed();
  }

  send(s: Session, command: string) {
    if (
      !this.sessions.includes(s) ||
      s.state !== 'open' ||
      !command.trim() ||
      command.length > 512 ||
      /[\r\n]/.test(command)
    )
      return false;
    this.transmit(s, 'send', command);
    return true;
  }

  clear(s: Session) {
    s.lines = [];
    s.size = 0;
    s.dropped = 0;
    s.paused = false;
    this.changed();
  }

  remove(s: Session) {
    if (live(s)) this.transmit(s, 'close');
    this.sessions = this.sessions.filter((x) => x !== s);
    this.changed();
  }

  release() {
    for (const s of this.sessions) if (live(s)) this.transmit(s, 'close');
    this.sessions = [];
  }

  check(devices: ConsoleDevice[], connected: boolean, blocked: boolean) {
    for (const s of this.sessions) {
      if (!connected && live(s)) {
        this.receive(s.id, s.target.port, 'disconnected', '', Date.now());
      } else if (s.state === 'opening' && Date.now() - s.started > 10000) {
        this.transmit(s, 'close');
        this.receive(s.id, s.target.port, 'timeout', '', Date.now());
      } else if (
        connected &&
        !blocked &&
        s.reconnect &&
        s.state === 'disconnected' &&
        s.target.serial
      ) {
        const matches = devices.filter(
          (d) =>
            d.serial === s.target.serial &&
            d.receiver === s.target.receiver &&
            (!s.target.hardwareId ||
              !d.hardwareId ||
              d.hardwareId === s.target.hardwareId)
        );
        if (!matches.length) s.sawRemoval = true;
        if (matches.length === 1 && (s.sawRemoval || matches[0].key !== s.target.key)) {
          this.open(matches[0], s.pinned, s);
        }
      }
    }
  }
}
