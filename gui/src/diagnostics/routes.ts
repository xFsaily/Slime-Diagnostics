// Stable deep links used by existing shortcuts, settings and USB preview.
const logs = 'tracker-logs';
export const diagnosticRoutes = {
  devices: '/beginner-usb',
  devicesLabel: 'diagnostics_usb-nav',
  logs,
  logsPath: '/settings/' + logs,
  logsLabel: 'settings-sidebar-tracker-logs',
} as const;

export function diagnosticLaunch(search: string) {
  const params = new URLSearchParams(search);
  return {
    usbOnly: params.get('usb-only') === '1',
    startAtHome: params.get('start') === 'home',
    host: params.get('ip') ?? 'localhost',
    port: params.get('port') ?? '21110',
  };
}
