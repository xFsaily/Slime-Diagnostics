import { useState } from 'react';
import { Button } from '@/components/commons/Button';
import { Typography } from '@/components/commons/Typography';
import { exportDiagnostics } from './diagnostic-log';

export function ExportDiagnostics() {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    name: string;
    partial: boolean;
  } | null>();
  async function save() {
    setBusy(true);
    setResult(undefined);
    try {
      setResult(await exportDiagnostics());
    } catch {
      setResult(null);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flex min-w-0 flex-col items-start gap-1">
      <Button
        variant="secondary"
        disabled={busy}
        onClick={() => void save()}
        id={busy ? 'beginner_debug-exporting' : 'beginner_debug-export'}
      />
      <div
        role="status"
        className="max-w-full text-xs [overflow-wrap:anywhere]"
      >
        {result === null ? (
          <Typography color="text-status-warning" id="beginner_debug-failed" />
        ) : result ? (
          <Typography
            color={
              result.partial ? 'text-status-warning' : 'text-status-success'
            }
            id={
              result.partial ? 'beginner_debug-partial' : 'beginner_debug-saved'
            }
            vars={{ name: result.name }}
          />
        ) : (
          <Typography color="secondary" id="beginner_debug-hint" />
        )}
      </div>
    </div>
  );
}
