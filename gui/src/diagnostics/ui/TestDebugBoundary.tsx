import { openLogFolder } from '@/diagnostics/client';
import type { ReactNode } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { Button } from '@/components/commons/Button';
import { Typography } from '@/components/commons/Typography';
import { error } from '@/utils/logging';
import { diagnostic } from './diagnostic-log';
import { ExportDiagnostics } from './ExportDiagnostics';

type TestArea = 'page' | 'rf-run' | 'rf-history';

export function TestDebugBoundary({
  area,
  children,
  context,
  onFailure,
}: {
  area: TestArea;
  children: ReactNode;
  context?: Record<string, string | number>;
  onFailure?: () => void;
}) {
  return (
    <ErrorBoundary
      onError={(cause, info) => {
        diagnostic('view.failed', {
          area,
          requestId: context?.requestId,
          mode: context?.mode,
          stage: context?.stage,
          pose: context?.pose,
          completed: context?.completed,
          reason: cause?.name,
        });
        onFailure?.();
        error('[Test debug] View failed', {
          area,
          ...context,
          reason: String(cause),
          stack: cause?.stack,
          componentStack: info.componentStack,
        });
      }}
      fallbackRender={({ resetErrorBoundary }) => (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-md bg-background-70 p-4"
        >
          <Typography
            bold
            color="text-status-warning"
            id={`diagnostics_usb-view-error-${area}`}
          />
          {area === 'rf-run' && (
            <Typography id="diagnostics_rf-view-recovery" />
          )}
          <div className="flex flex-wrap gap-2">
            <ExportDiagnostics />
            {area !== 'rf-run' && (
              <Button
                variant="primary"
                onClick={() => resetErrorBoundary()}
                id="settings-serial-retry"
              />
            )}
            {openLogFolder && (
              <Button
                variant="secondary"
                onClick={() =>
                  openLogFolder().catch((cause) =>
                    error('Failed to open logs folder', cause)
                  )
                }
                id="websocket-error-logs"
              />
            )}
          </div>
        </div>
      )}
    >
      {children}
    </ErrorBoundary>
  );
}
