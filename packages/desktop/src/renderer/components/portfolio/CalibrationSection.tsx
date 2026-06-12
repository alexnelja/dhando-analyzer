import React from 'react';
import type { BrierCalibrationResult } from '@dhando/core';
import { formatPct } from '../../lib/format';

interface CalibrationSectionProps {
  calibration: BrierCalibrationResult | null;
}

/**
 * Brier calibration: mean Brier score, skill score, 10-bucket calibration
 * curve as simple div bars, and a well-calibrated verdict.
 */
export function CalibrationSection({ calibration }: CalibrationSectionProps) {
  return (
    <div className="bg-white rounded-xl border border-gray-200/60 p-5 mb-6">
      <h3 className="text-sm font-semibold text-gray-700 mb-3">Calibration</h3>

      {calibration === null ? (
        <p className="text-xs text-gray-400">Resolve journal predictions to see calibration.</p>
      ) : (
        <>
          <div className="flex items-center gap-6 mb-4 text-xs">
            <div>
              <span className="text-gray-400">Mean Brier </span>
              {/* Brier is a score (0 best, 0.25 = coin flip), not a ratio — shown as-is */}
              <span className="font-medium text-gray-700">
                {calibration.meanBrierScore.toFixed(3)}
              </span>
            </div>
            <div>
              <span className="text-gray-400">Skill score </span>
              <span className="font-medium text-gray-700">{formatPct(calibration.skillScore)}</span>
            </div>
            <div>
              <span className="text-gray-400">Predictions </span>
              <span className="font-medium text-gray-700">{calibration.totalPredictions}</span>
            </div>
            <span
              className="ml-auto px-2 py-0.5 rounded-full text-[10px] font-medium"
              style={
                calibration.isWellCalibrated
                  ? { color: '#788c5d', backgroundColor: 'rgba(120,140,93,0.12)', border: '1px solid rgba(120,140,93,0.3)' }
                  : { color: '#d97757', backgroundColor: 'rgba(217,119,87,0.12)', border: '1px solid rgba(217,119,87,0.3)' }
              }
            >
              {calibration.isWellCalibrated ? 'Well calibrated' : 'Not well calibrated'}
            </span>
          </div>

          <div className="space-y-1">
            {calibration.calibrationCurve.map((b) => (
              <div key={b.range} className="flex items-center gap-2">
                <span className="w-20 text-[10px] font-mono text-gray-400">{b.range}</span>
                <div className="flex-1 h-2 bg-gray-100 rounded overflow-hidden">
                  {b.count > 0 && (
                    <div
                      className="h-full rounded"
                      style={{
                        width: `${Math.round(Math.min(1, Math.max(0, b.avgActual)) * 100)}%`,
                        backgroundColor: '#6a9bcc',
                      }}
                    />
                  )}
                </div>
                <span className="w-32 text-[10px] text-gray-500 text-right">
                  {b.count > 0
                    ? `${formatPct(b.avgActual, 0)} actual vs ${formatPct(b.avgPredicted, 0)} (n=${b.count})`
                    : '·'}
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
