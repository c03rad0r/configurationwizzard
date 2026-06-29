import { useState, useEffect, useCallback } from 'preact/hooks';
import { ubusCall } from '../lib/ubus';
import { navigate } from '../lib/router';
import { withBase } from '../lib/paths';

/**
 * TollGate configuration wizard.
 *
 * Guides an operator through initial setup in four focused steps plus a review:
 *   1. Mints        — choose which Cashu mints to accept
 *   2. Pricing      — per-byte vs time-based metering, step size, margin
 *   3. Profit share — how revenue splits between identities
 *   4. Upstream WiFi— scan for and connect to an upstream network
 *   5. Review       — confirm and save the merged config
 *
 * It reads the live config via `tollgate.config_get`, lets the operator edit a
 * local copy step by step, and on save writes the whole merged config back with
 * `tollgate.config_save` (flipping `show_setup` to false so the dashboard banner
 * goes away). Because it is part of the same admin SPA, it runs identically
 * inside the OpenWrt LuCI webview and a standalone browser.
 */

type Mint = {
  url: string;
  price_per_step?: number;
  min_balance?: number;
  price_unit?: string;
  [k: string]: any;
};

type ProfitShare = { factor: number; identity: string };

type UpstreamWifi = {
  enabled?: boolean;
  ssid?: string;
  passphrase?: string;
  encryption?: string;
  radio?: string;
  [k: string]: any;
};

type ScannedNetwork = {
  ssid: string;
  signal: number;
  encryption: string;
  bssid: string;
  radio: string;
};

type StepId = 'mints' | 'pricing' | 'profit' | 'wifi' | 'review';

const STEPS: { id: StepId; label: string }[] = [
  { id: 'mints', label: 'Cashu Mints' },
  { id: 'pricing', label: 'Pricing' },
  { id: 'profit', label: 'Profit Share' },
  { id: 'wifi', label: 'Upstream WiFi' },
  { id: 'review', label: 'Review' },
];

function signalQuality(dbm: number): { label: string; color: string } {
  if (dbm >= -50) return { label: 'Excellent', color: 'var(--success)' };
  if (dbm >= -60) return { label: 'Good', color: '#4da6ff' };
  if (dbm >= -70) return { label: 'Fair', color: '#e88a3a' };
  return { label: 'Weak', color: 'var(--error)' };
}

function shortEncryption(enc: string): string {
  if (!enc || enc === 'none') return 'Open';
  if (enc.includes('WPA3')) return 'WPA3';
  if (enc.includes('WPA2')) return 'WPA2';
  if (enc.includes('WPA')) return 'WPA';
  return enc;
}

export default function SetupWizard() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [stepIdx, setStepIdx] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState('');
  const [complete, setComplete] = useState(false);

  // editable config snapshot
  const [mints, setMints] = useState<Mint[]>([]);
  const [metric, setMetric] = useState<'bytes' | 'milliseconds'>('bytes');
  const [stepSize, setStepSize] = useState<number>(22020096);
  const [margin, setMargin] = useState<number>(0.1);
  const [profit, setProfit] = useState<ProfitShare[]>([]);
  const [upstream, setUpstream] = useState<UpstreamWifi>({});

  // full original config — we merge our edits into it on save so unrelated
  // fields (upstream_detector, etc.) are preserved verbatim.
  const [fullConfig, setFullConfig] = useState<Record<string, any>>({});

  // mints add-form
  const [mintUrl, setMintUrl] = useState('');

  // wifi scan state
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [scanResults, setScanResults] = useState<ScannedNetwork[]>([]);
  const [connectingSsid, setConnectingSsid] = useState<string | null>(null);
  const [connectPass, setConnectPass] = useState('');
  const [selectedSsid, setSelectedSsid] = useState<string>('');

  const fetchConfig = useCallback(async () => {
    try {
      const res = await ubusCall('tollgate', 'config_get');
      const cfg = res?.data?.config || {};
      setFullConfig(cfg);
      setMints(Array.isArray(cfg.accepted_mints) ? cfg.accepted_mints : []);
      setMetric(cfg.metric === 'milliseconds' ? 'milliseconds' : 'bytes');
      setStepSize(typeof cfg.step_size === 'number' ? cfg.step_size : 22020096);
      setMargin(typeof cfg.margin === 'number' ? cfg.margin : 0.1);
      setProfit(Array.isArray(cfg.profit_share) ? cfg.profit_share : []);
      setUpstream(cfg.upstream_wifi || {});
      if (cfg.upstream_wifi?.ssid) setSelectedSsid(cfg.upstream_wifi.ssid);
      setError('');
    } catch (err: any) {
      setError(err.message || 'Failed to load configuration');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchConfig();
  }, [fetchConfig]);

  async function doScan() {
    setScanning(true);
    setScanError('');
    try {
      const data = await ubusCall('tollgate', 'upstream_scan');
      if (data?.success) {
        const results: ScannedNetwork[] = (data.data || [])
          .filter((n: ScannedNetwork) => n.ssid !== '(hidden)')
          .sort((a: ScannedNetwork, b: ScannedNetwork) => b.signal - a.signal);
        setScanResults(results);
      } else {
        setScanError(data?.error || 'Scan failed');
      }
    } catch (err: any) {
      setScanError(err.message || 'Scan failed');
    } finally {
      setScanning(false);
    }
  }

  async function doConnect(net: ScannedNetwork) {
    setConnectingSsid(net.ssid);
    setScanError('');
    try {
      const params: Record<string, string> = { ssid: net.ssid };
      if (connectPass) params.passphrase = connectPass;
      const data = await ubusCall('tollgate', 'upstream_connect', params);
      if (data?.success) {
        setSelectedSsid(net.ssid);
        setUpstream((u) => ({
          ...u,
          enabled: true,
          ssid: net.ssid,
          radio: net.radio,
          encryption: net.encryption,
        }));
        setConnectPass('');
      } else {
        setScanError(data?.error || 'Connection failed');
      }
    } catch (err: any) {
      setScanError(err.message || 'Connection failed');
    } finally {
      setConnectingSsid(null);
    }
  }

  function addMint() {
    const url = mintUrl.trim();
    if (!url) return;
    setMints((m) => [...m, { url, price_per_step: 1, min_balance: 64, price_unit: 'sats' }]);
    setMintUrl('');
  }

  function removeMint(idx: number) {
    setMints((m) => m.filter((_, i) => i !== idx));
  }

  function updateMint(idx: number, patch: Partial<Mint>) {
    setMints((m) => m.map((mi, i) => (i === idx ? { ...mi, ...patch } : mi)));
  }

  function addProfit() {
    setProfit((p) => [...p, { factor: 0, identity: '' }]);
  }
  function removeProfit(idx: number) {
    setProfit((p) => p.filter((_, i) => i !== idx));
  }
  function updateProfit(idx: number, patch: Partial<ProfitShare>) {
    setProfit((p) => p.map((pi, i) => (i === idx ? { ...pi, ...patch } : pi)));
  }

  const step = STEPS[stepIdx];

  function canAdvance(): boolean {
    switch (step.id) {
      case 'mints':
        return mints.length > 0 && mints.every((m) => m.url && m.url.trim());
      case 'pricing':
        return stepSize > 0 && margin >= 0 && margin <= 1;
      case 'profit':
        // factors should be in [0,1]; identities optional but if present non-empty
        return profit.every((p) => p.factor >= 0 && p.factor <= 1);
      case 'wifi':
        // upstream is optional — allow skipping, but if they started, a selection is fine
        return true;
      case 'review':
        return !saving;
    }
  }

  function next() {
    if (stepIdx < STEPS.length - 1) setStepIdx(stepIdx + 1);
  }
  function back() {
    if (stepIdx > 0) setStepIdx(stepIdx - 1);
  }

  async function save() {
    setSaving(true);
    setSaveMsg('');
    try {
      const merged: Record<string, any> = { ...fullConfig };
      merged.accepted_mints = mints;
      merged.metric = metric;
      merged.step_size = stepSize;
      merged.margin = margin;
      merged.profit_share = profit;
      if (selectedSsid) {
        merged.upstream_wifi = {
          ...(fullConfig.upstream_wifi || {}),
          ...upstream,
          enabled: true,
          ssid: selectedSsid,
        };
      } else {
        merged.upstream_wifi = fullConfig.upstream_wifi || {};
      }
      // wizard finished — stop advertising it on the dashboard
      merged.show_setup = false;

      const res = await ubusCall('tollgate', 'config_save', {
        json: JSON.stringify(merged),
      });
      if (res?.success === false) {
        setSaveMsg(res.error || 'Save failed');
        setSaving(false);
        return;
      }
      setComplete(true);
    } catch (err: any) {
      setSaveMsg(err.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="wizard-screen">
        <div className="loading-spinner loading-spinner-lg" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="wizard-screen">
        <div className="flex flex-col gap-sm" style={{ maxWidth: 420 }}>
          <p className="error-text">{error}</p>
          <button className="btn btn-secondary btn-sm" onClick={fetchConfig}>
            Retry
          </button>
        </div>
      </div>
    );
  }

  if (complete) {
    return (
      <div className="wizard-screen">
        <div data-testid="wizard-complete" className="wizard-complete-card animate-in">
          <div className="wizard-complete-icon">✓</div>
          <h2>TollGate is set up</h2>
          <p className="text-dim">
            Your configuration has been saved. Restart the tollgate service to
            apply the changes.
          </p>
          <div className="flex gap-sm" style={{ marginTop: '1rem' }}>
            <button
              className="btn btn-primary btn-sm"
              onClick={() => navigate('dashboard')}
            >
              Go to Dashboard
            </button>
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => {
                setComplete(false);
                setStepIdx(0);
                fetchConfig();
              }}
            >
              Run Again
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="wizard-screen">
      <div className="wizard-container">
        {/* Header */}
        <div className="wizard-header animate-in">
          <img
            src={withBase('assets/logo/colour/net4sats-logo-colour.svg')}
            alt="TollGate"
            style={{ height: '28px' }}
          />
          <h1 data-testid="wizard-title" className="wizard-title">
            TollGate Setup
          </h1>
        </div>

        {/* Stepper */}
        <ol className="wizard-stepper">
          {STEPS.map((s, i) => {
            const state =
              i < stepIdx ? 'done' : i === stepIdx ? 'current' : 'todo';
            return (
              <li
                key={s.id}
                className={`wizard-stepper-item wizard-stepper-${state}`}
              >
                <span className="wizard-stepper-dot">{i + 1}</span>
                <span className="wizard-stepper-label">{s.label}</span>
              </li>
            );
          })}
        </ol>

        {/* Step body */}
        <div className="wizard-body card animate-in-delay-1">
          <div className="card-header">
            <div
              className="card-title"
              data-testid="wizard-step-name"
            >
              {step.label}
            </div>
          </div>
          <div className="card-body">
            {step.id === 'mints' && (
              <MintsStep
                mints={mints}
                mintUrl={mintUrl}
                setMintUrl={setMintUrl}
                onAdd={addMint}
                onRemove={removeMint}
                onUpdate={updateMint}
              />
            )}
            {step.id === 'pricing' && (
              <PricingStep
                metric={metric}
                setMetric={setMetric}
                stepSize={stepSize}
                setStepSize={setStepSize}
                margin={margin}
                setMargin={setMargin}
              />
            )}
            {step.id === 'profit' && (
              <ProfitStep
                profit={profit}
                onAdd={addProfit}
                onRemove={removeProfit}
                onUpdate={updateProfit}
              />
            )}
            {step.id === 'wifi' && (
              <WifiStep
                scanning={scanning}
                scanError={scanError}
                scanResults={scanResults}
                selectedSsid={selectedSsid}
                connectingSsid={connectingSsid}
                connectPass={connectPass}
                setConnectPass={setConnectPass}
                onScan={doScan}
                onConnect={doConnect}
              />
            )}
            {step.id === 'review' && (
              <ReviewStep
                mints={mints}
                metric={metric}
                stepSize={stepSize}
                margin={margin}
                profit={profit}
                selectedSsid={selectedSsid}
              />
            )}

            {saveMsg && <p className="error-text" style={{ marginTop: '0.75rem' }}>{saveMsg}</p>}
          </div>
        </div>

        {/* Footer nav */}
        <div className="wizard-footer animate-in-delay-2">
          <button
            className="btn btn-secondary btn-sm"
            onClick={back}
            disabled={stepIdx === 0}
            data-testid="wizard-back"
          >
            Back
          </button>
          <div className="wizard-footer-right">
            <button
              className="btn btn-secondary btn-sm"
              onClick={() => navigate('dashboard')}
            >
              Cancel
            </button>
            {step.id === 'review' ? (
              <button
                className="btn btn-primary btn-sm"
                onClick={save}
                disabled={!canAdvance()}
                data-testid="wizard-save"
              >
                {saving ? 'Saving…' : 'Save Configuration'}
              </button>
            ) : (
              <button
                className="btn btn-primary btn-sm"
                onClick={next}
                disabled={!canAdvance()}
                data-testid="wizard-next"
              >
                Next
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/* ── Step components ─────────────────────────────────────────────── */

function MintsStep({
  mints,
  mintUrl,
  setMintUrl,
  onAdd,
  onRemove,
  onUpdate,
}: {
  mints: Mint[];
  mintUrl: string;
  setMintUrl: (v: string) => void;
  onAdd: () => void;
  onRemove: (idx: number) => void;
  onUpdate: (idx: number, patch: Partial<Mint>) => void;
}) {
  return (
    <div className="flex flex-col gap-md">
      <p className="text-dim" style={{ fontSize: 'var(--font-size-small)' }}>
        Choose which Cashu mints this TollGate will accept. Each mint sets its
        own price per metered step.
      </p>

      {mints.length === 0 && (
        <p className="text-dim" style={{ fontSize: 'var(--font-size-small)' }}>
          No mints yet — add at least one to continue.
        </p>
      )}

      {mints.map((mint, idx) => (
        <div key={idx} className="wizard-mint-row" data-testid="mint-row">
          <div className="input-group" style={{ flex: 2 }}>
            <label className="input-label">Mint URL</label>
            <input
              type="url"
              className="input"
              data-testid="mint-url-field"
              value={mint.url}
              onInput={(e) =>
                onUpdate(idx, { url: (e.target as HTMLInputElement).value })
              }
              placeholder="https://mint.example.com"
            />
          </div>
          <div className="input-group" style={{ flex: 1 }}>
            <label className="input-label">Price / step (sats)</label>
            <input
              type="number"
              className="input"
              data-testid="mint-price-input"
              value={mint.price_per_step ?? 1}
              min={0}
              onInput={(e) =>
                onUpdate(idx, {
                  price_per_step: parseInt(
                    (e.target as HTMLInputElement).value || '0',
                    10,
                  ),
                })
              }
            />
          </div>
          <button
            className="btn btn-danger btn-sm"
            data-testid="mint-remove-btn"
            style={{ alignSelf: 'flex-end' }}
            onClick={() => onRemove(idx)}
          >
            Remove
          </button>
        </div>
      ))}

      <div className="wizard-add-row">
        <div className="input-group" style={{ flex: 1 }}>
          <label className="input-label">Add a mint URL</label>
          <input
            type="url"
            className="input"
            data-testid="mint-url-input"
            value={mintUrl}
            onInput={(e) => setMintUrl((e.target as HTMLInputElement).value)}
            placeholder="https://mint.example.com"
            onKeyDown={(e) => {
              if (e.key === 'Enter') onAdd();
            }}
          />
        </div>
        <button
          className="btn btn-secondary btn-sm"
          data-testid="mint-add-btn"
          style={{ alignSelf: 'flex-end' }}
          onClick={onAdd}
          disabled={!mintUrl.trim()}
        >
          + Add Mint
        </button>
      </div>
    </div>
  );
}

function PricingStep({
  metric,
  setMetric,
  stepSize,
  setStepSize,
  margin,
  setMargin,
}: {
  metric: 'bytes' | 'milliseconds';
  setMetric: (m: 'bytes' | 'milliseconds') => void;
  stepSize: number;
  setStepSize: (n: number) => void;
  margin: number;
  setMargin: (n: number) => void;
}) {
  return (
    <div className="flex flex-col gap-md">
      <p className="text-dim" style={{ fontSize: 'var(--font-size-small)' }}>
        Choose how TollGate meters usage and how much each step costs.
      </p>

      <div className="wizard-radio-group">
        <label className={`wizard-radio-card ${metric === 'bytes' ? 'selected' : ''}`}>
          <input
            type="radio"
            name="pricing-model"
            value="bytes"
            data-testid="pricing-model-bytes"
            checked={metric === 'bytes'}
            onChange={() => setMetric('bytes')}
          />
          <div>
            <strong>Per-byte</strong>
            <span className="text-dim">Charge by data transferred</span>
          </div>
        </label>
        <label
          className={`wizard-radio-card ${metric === 'milliseconds' ? 'selected' : ''}`}
        >
          <input
            type="radio"
            name="pricing-model"
            value="milliseconds"
            data-testid="pricing-model-time"
            checked={metric === 'milliseconds'}
            onChange={() => setMetric('milliseconds')}
          />
          <div>
            <strong>Time-based</strong>
            <span className="text-dim">Charge by connection duration</span>
          </div>
        </label>
      </div>

      <div className="input-group">
        <label className="input-label">
          Step size {metric === 'bytes' ? '(bytes)' : '(milliseconds)'}
        </label>
        <input
          type="number"
          className="input"
          data-testid="step-size-input"
          value={stepSize}
          min={1}
          onInput={(e) =>
            setStepSize(
              parseInt((e.target as HTMLInputElement).value || '0', 10),
            )
          }
        />
      </div>

      <div className="input-group">
        <label className="input-label">Margin (0.0 – 1.0)</label>
        <input
          type="number"
          className="input"
          data-testid="margin-input"
          value={margin}
          min={0}
          max={1}
          step={0.01}
          onInput={(e) =>
            setMargin(parseFloat((e.target as HTMLInputElement).value || '0'))
          }
        />
      </div>
    </div>
  );
}

function ProfitStep({
  profit,
  onAdd,
  onRemove,
  onUpdate,
}: {
  profit: ProfitShare[];
  onAdd: () => void;
  onRemove: (idx: number) => void;
  onUpdate: (idx: number, patch: Partial<ProfitShare>) => void;
}) {
  const total = profit.reduce((s, p) => s + (Number(p.factor) || 0), 0);
  return (
    <div className="flex flex-col gap-md">
      <p className="text-dim" style={{ fontSize: 'var(--font-size-small)' }}>
        Split revenue between identities. Factors are fractions of 1.0
        (current total: <strong>{total.toFixed(2)}</strong>).
      </p>

      {profit.map((p, idx) => (
        <div key={idx} className="wizard-mint-row" data-testid="profit-row">
          <div className="input-group" style={{ flex: 1 }}>
            <label className="input-label">Identity</label>
            <input
              type="text"
              className="input"
              data-testid="profit-identity-input"
              value={p.identity}
              onInput={(e) =>
                onUpdate(idx, {
                  identity: (e.target as HTMLInputElement).value,
                })
              }
              placeholder="operator / treasury / partner"
            />
          </div>
          <div className="input-group" style={{ flex: 1 }}>
            <label className="input-label">Factor (0.0 – 1.0)</label>
            <input
              type="number"
              className="input"
              data-testid="profit-factor-input"
              value={p.factor}
              min={0}
              max={1}
              step={0.01}
              onInput={(e) =>
                onUpdate(idx, {
                  factor: parseFloat(
                    (e.target as HTMLInputElement).value || '0',
                  ),
                })
              }
            />
          </div>
          <button
            className="btn btn-danger btn-sm"
            data-testid="profit-remove-btn"
            style={{ alignSelf: 'flex-end' }}
            onClick={() => onRemove(idx)}
          >
            Remove
          </button>
        </div>
      ))}

      <button
        className="btn btn-secondary btn-sm"
        data-testid="profit-add-btn"
        style={{ alignSelf: 'flex-start' }}
        onClick={onAdd}
      >
        + Add Profit Share
      </button>
    </div>
  );
}

function WifiStep({
  scanning,
  scanError,
  scanResults,
  selectedSsid,
  connectingSsid,
  connectPass,
  setConnectPass,
  onScan,
  onConnect,
}: {
  scanning: boolean;
  scanError: string;
  scanResults: ScannedNetwork[];
  selectedSsid: string;
  connectingSsid: string | null;
  connectPass: string;
  setConnectPass: (v: string) => void;
  onScan: () => void;
  onConnect: (n: ScannedNetwork) => void;
}) {
  return (
    <div className="flex flex-col gap-md">
      <p className="text-dim" style={{ fontSize: 'var(--font-size-small)' }}>
        Connect TollGate to an upstream WiFi network for internet. You can skip
        this if the device is already online.
      </p>

      <div className="flex items-center gap-sm">
        <button
          className="btn btn-primary btn-sm"
          data-testid="wifi-scan-btn"
          onClick={onScan}
          disabled={scanning}
        >
          {scanning ? 'Scanning…' : 'Scan for Networks'}
        </button>
        {selectedSsid && (
          <span data-testid="wifi-selected" className="badge badge-success">
            Connected: {selectedSsid}
          </span>
        )}
      </div>

      {scanError && <p className="error-text">{scanError}</p>}

      {connectPass && (
        <div className="input-group">
          <label className="input-label">Passphrase (for next connect)</label>
          <input
            type="password"
            className="input"
            value={connectPass}
            onInput={(e) => setConnectPass((e.target as HTMLInputElement).value)}
            placeholder="Leave blank for open networks"
          />
        </div>
      )}

      <div className="wizard-scan-list">
        {scanResults.map((net) => {
          const q = signalQuality(net.signal);
          const isSelected = selectedSsid === net.ssid;
          return (
            <div
              key={net.bssid || net.ssid}
              className="wizard-scan-item"
              data-testid="scan-result"
            >
              <div className="scan-item-info">
                <span className="scan-item-ssid">{net.ssid}</span>
                <span className="text-dim text-mono" style={{ fontSize: 'var(--font-size-xsmall)' }}>
                  {shortEncryption(net.encryption)} · {net.radio}
                </span>
              </div>
              <div className="scan-item-meta">
                <span className="badge" style={{ color: q.color, borderColor: q.color }}>
                  {q.label}
                </span>
                {isSelected ? (
                  <span className="badge badge-success">Selected</span>
                ) : (
                  <button
                    className="btn btn-secondary btn-sm"
                    data-testid="wifi-connect-btn"
                    disabled={connectingSsid === net.ssid}
                    onClick={() => onConnect(net)}
                  >
                    {connectingSsid === net.ssid ? 'Connecting…' : 'Connect'}
                  </button>
                )}
              </div>
            </div>
          );
        })}
        {scanResults.length === 0 && !scanning && (
          <p className="text-dim" style={{ fontSize: 'var(--font-size-small)' }}>
            No networks yet — press Scan.
          </p>
        )}
      </div>
    </div>
  );
}

function ReviewStep({
  mints,
  metric,
  stepSize,
  margin,
  profit,
  selectedSsid,
}: {
  mints: Mint[];
  metric: string;
  stepSize: number;
  margin: number;
  profit: ProfitShare[];
  selectedSsid: string;
}) {
  const rows: { label: string; value: any; testid?: string }[] = [
    { label: 'Pricing model', value: metric === 'milliseconds' ? 'Time-based (milliseconds)' : 'Per-byte (bytes)', testid: 'review-pricing' },
    { label: 'Step size', value: stepSize.toLocaleString() },
    { label: 'Margin', value: margin },
    {
      label: 'Accepted mints',
      value: mints.length ? mints.map((m) => m.url).join(', ') : '—',
      testid: 'review-mints',
    },
    {
      label: 'Profit share',
      value: profit.length
        ? profit.map((p) => `${p.identity || '—'} (${p.factor})`).join(', ')
        : '—',
      testid: 'review-profit',
    },
    {
      label: 'Upstream WiFi',
      value: selectedSsid || 'Not configured',
      testid: 'review-upstream',
    },
  ];

  return (
    <div className="flex flex-col gap-sm">
      <p className="text-dim" style={{ fontSize: 'var(--font-size-small)' }}>
        Review your settings. Saving writes the configuration and dismisses this
        wizard.
      </p>
      {rows.map((r) => (
        <div key={r.label} className="stat-row" data-testid={r.testid}>
          <span className="stat-label">{r.label}</span>
          <span className="stat-value">{r.value}</span>
        </div>
      ))}
    </div>
  );
}
