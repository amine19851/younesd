import { useSettingsStore } from '../store/settingsStore';
import { buildMobileAuthHeaders } from './mobileAuthHeaders';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';

export interface LanSubnetInfo {
  subnetPrefix: string; // e.g. "192.168.1"
  port: number;
  currentHostOctet: number;
}

export interface LanDiscoveryResult {
  found: boolean;
  serverUrl?: string;
  serverFingerprint?: string;
  probedCount: number;
}

const PRIVATE_LAN_IPV4_RE =
  /^(192\.168\.\d{1,3}|10\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3})\.(\d{1,3})$/;

const NEGATIVE_SWEEP_COOLDOWN_MS = 30_000;
let activeDiscoveryPromise: Promise<LanDiscoveryResult> | null = null;
let lastFailedSweepAt = 0;

export function resetLanDiscoveryStateForTests(): void {
  activeDiscoveryPromise = null;
  lastFailedSweepAt = 0;
}

export function extractPrivateLanSubnet(rawUrl: string | null | undefined): LanSubnetInfo | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:') return null;
    const match = PRIVATE_LAN_IPV4_RE.exec(parsed.hostname);
    if (!match) return null;
    const octet = Number(match[2]);
    if (!Number.isInteger(octet) || octet < 1 || octet > 254) return null;
    const port = parsed.port ? Number(parsed.port) : 80;
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return null;
    return {
      subnetPrefix: match[1],
      port,
      currentHostOctet: octet,
    };
  } catch {
    return null;
  }
}

export function buildOrderedProbeOctets(currentHostOctet: number, maxHosts = 253): number[] {
  const ordered: number[] = [];
  const seen = new Set<number>([currentHostOctet]);

  // 1) Prioritize nearby DHCP lease offsets (±20 around previous IP)
  for (let delta = 1; delta <= 20; delta++) {
    for (const candidate of [currentHostOctet + delta, currentHostOctet - delta]) {
      if (candidate >= 2 && candidate <= 254 && !seen.has(candidate)) {
        seen.add(candidate);
        ordered.push(candidate);
      }
    }
  }

  // 2) Common desktop static/DHCP ranges (2..254, plus .1 last)
  for (let host = 2; host <= 254; host++) {
    if (!seen.has(host)) {
      seen.add(host);
      ordered.push(host);
    }
  }
  if (!seen.has(1)) ordered.push(1);

  return ordered.slice(0, Math.max(1, maxHosts));
}

export async function discoverMovedLanServer(params?: {
  previousServerUrl?: string | null;
  apiToken?: string | null;
  deviceId?: string | null;
  expectedFingerprint?: string | null;
  timeoutMs?: number;
  concurrency?: number;
  maxHosts?: number;
  ignoreCooldown?: boolean;
}): Promise<LanDiscoveryResult> {
  if (activeDiscoveryPromise) {
    return activeDiscoveryPromise;
  }

  const settings = useSettingsStore.getState();
  const previousUrl = params?.previousServerUrl ?? settings.serverUrl;
  const apiToken = (params?.apiToken ?? settings.apiToken ?? '').trim();
  const deviceId = (params?.deviceId ?? settings.deviceId ?? '').trim();
  const expectedFingerprint = (
    params?.expectedFingerprint ??
    settings.serverFingerprint ??
    ''
  ).trim();

  if (!apiToken || !deviceId) {
    return { found: false, probedCount: 0 };
  }

  const subnet = extractPrivateLanSubnet(previousUrl);
  if (!subnet) {
    return { found: false, probedCount: 0 };
  }

  const now = Date.now();
  if (!params?.ignoreCooldown && now - lastFailedSweepAt < NEGATIVE_SWEEP_COOLDOWN_MS) {
    return { found: false, probedCount: 0 };
  }

  const timeoutMs = params?.timeoutMs ?? 650;
  const concurrency = Math.max(4, Math.min(params?.concurrency ?? 24, 40));
  const octets = buildOrderedProbeOctets(subnet.currentHostOctet, params?.maxHosts ?? 253);
  const headers = buildMobileAuthHeaders({
    apiToken,
    deviceId,
    includeContentType: false,
  });

  activeDiscoveryPromise = (async (): Promise<LanDiscoveryResult> => {
    let probedCount = 0;

    for (let i = 0; i < octets.length; i += concurrency) {
      const batch = octets.slice(i, i + concurrency);
      const batchResults = await Promise.all(
        batch.map(async octet => {
          const candidateUrl = `http://${subnet.subnetPrefix}.${octet}:${subnet.port}`;
          probedCount += 1;
          try {
            const res = await fetchWithTimeout(
              `${candidateUrl}/api/mobile/verify`,
              { method: 'GET', headers },
              timeoutMs
            );
            if (!res.ok) return null;
            const body = (await res.json?.().catch(() => null)) as {
              verified?: boolean;
              serverFingerprint?: string;
            } | null;
            if (body?.verified !== true) return null;
            if (
              expectedFingerprint &&
              typeof body.serverFingerprint === 'string' &&
              body.serverFingerprint.trim() &&
              body.serverFingerprint.trim() !== expectedFingerprint
            ) {
              return null;
            }
            return {
              serverUrl: candidateUrl,
              serverFingerprint:
                typeof body.serverFingerprint === 'string'
                  ? body.serverFingerprint.trim()
                  : expectedFingerprint || undefined,
            };
          } catch {
            return null;
          }
        })
      );

      const winner = batchResults.find(Boolean);
      if (winner) {
        useSettingsStore.getState().setSettings({
          serverUrl: winner.serverUrl,
          ...(winner.serverFingerprint ? { serverFingerprint: winner.serverFingerprint } : {}),
        });
        return {
          found: true,
          serverUrl: winner.serverUrl,
          serverFingerprint: winner.serverFingerprint,
          probedCount,
        };
      }
    }

    lastFailedSweepAt = Date.now();
    return { found: false, probedCount };
  })();

  try {
    return await activeDiscoveryPromise;
  } finally {
    activeDiscoveryPromise = null;
  }
}
