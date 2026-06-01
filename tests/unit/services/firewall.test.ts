import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mock execa ────────────────────────────────────────────────────────────────
const execaMock = vi.fn();
vi.mock('execa', () => ({ execa: execaMock }));

// ── Mock system (isCommandAvailable) ─────────────────────────────────────────
const isCommandAvailableMock = vi.fn();
vi.mock('../../../src/services/system.js', () => ({
  isCommandAvailable: isCommandAvailableMock,
}));

// ── Mock logger ───────────────────────────────────────────────────────────────
vi.mock('../../../src/utils/logger.js', () => ({
  logger: { success: vi.fn(), warn: vi.fn(), debug: vi.fn(), step: vi.fn(), error: vi.fn() },
}));

const { detectFirewall, configureFirewall, getFirewallStatus, isPortOpen, listeningPorts } =
  await import('../../../src/services/firewall.js');

// ── Fixtures ──────────────────────────────────────────────────────────────────

const UFW_STATUS_ACTIVE_ALL = `
Status: active
Logging: on (low)
Default: deny (incoming), allow (outgoing), disabled (routed)
New profiles: skip

To                         Action      From
--                         ------      ----
OpenSSH                    ALLOW IN    Anywhere
Nginx HTTP                 ALLOW IN    Anywhere
Nginx Full                 ALLOW IN    Anywhere
OpenSSH (v6)               ALLOW IN    Anywhere (v6)
Nginx HTTP (v6)            ALLOW IN    Anywhere (v6)
Nginx Full (v6)            ALLOW IN    Anywhere (v6)
`;

const UFW_STATUS_ACTIVE_PARTIAL = `
Status: active

To                         Action      From
--                         ------      ----
OpenSSH                    ALLOW IN    Anywhere
`;

const UFW_STATUS_INACTIVE = `Status: inactive`;

const SS_OUTPUT = `
Netid  State   Recv-Q  Send-Q  Local Address:Port  Peer Address:Port
tcp    LISTEN  0       128     0.0.0.0:22           0.0.0.0:*
tcp    LISTEN  0       511     0.0.0.0:80           0.0.0.0:*
tcp    LISTEN  0       511     0.0.0.0:443          0.0.0.0:*
tcp    LISTEN  0       128     127.0.0.1:3000       0.0.0.0:*
`;

// ─────────────────────────────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks();
});

// ── detectFirewall ────────────────────────────────────────────────────────────

describe('detectFirewall', () => {
  it('returns ufw when ufw is available', async () => {
    isCommandAvailableMock.mockResolvedValueOnce(true);
    expect(await detectFirewall()).toBe('ufw');
    expect(isCommandAvailableMock).toHaveBeenCalledWith('ufw');
  });

  it('returns firewalld when only firewall-cmd is available', async () => {
    isCommandAvailableMock.mockResolvedValueOnce(false); // ufw
    isCommandAvailableMock.mockResolvedValueOnce(true); // firewall-cmd
    expect(await detectFirewall()).toBe('firewalld');
  });

  it('returns none when neither firewall is available', async () => {
    isCommandAvailableMock.mockResolvedValue(false);
    expect(await detectFirewall()).toBe('none');
  });
});

// ── configureFirewall (ufw) ───────────────────────────────────────────────────

describe('configureFirewall — ufw', () => {
  function setupUfw() {
    // detectFirewall → ufw present
    isCommandAvailableMock.mockResolvedValueOnce(true);
  }

  it('skips rules that are already present and does not re-enable ufw', async () => {
    setupUfw();
    // getUfwStatusOutput
    execaMock.mockResolvedValueOnce({ stdout: UFW_STATUS_ACTIVE_ALL });

    await configureFirewall();

    // Only status call — no ufw allow calls needed
    expect(execaMock).toHaveBeenCalledTimes(1);
    expect(execaMock).toHaveBeenCalledWith('ufw', ['status', 'verbose']);
  });

  it('adds only missing rules when some are absent', async () => {
    setupUfw();
    // ufw status: only OpenSSH present, HTTP and Full missing; ufw is active
    execaMock.mockResolvedValueOnce({ stdout: UFW_STATUS_ACTIVE_PARTIAL });
    // ufw allow Nginx HTTP
    execaMock.mockResolvedValueOnce({ stdout: '' });
    // ufw allow Nginx Full
    execaMock.mockResolvedValueOnce({ stdout: '' });

    await configureFirewall();

    const allowCalls = execaMock.mock.calls.filter((c) => c[0] === 'ufw' && c[1][0] === 'allow');
    expect(allowCalls).toHaveLength(2);
    expect(allowCalls[0][1]).toEqual(['allow', 'Nginx HTTP']);
    expect(allowCalls[1][1]).toEqual(['allow', 'Nginx Full']);
  });

  it('enables ufw when it is currently inactive', async () => {
    setupUfw();
    execaMock.mockResolvedValueOnce({ stdout: UFW_STATUS_INACTIVE }); // status
    // allow calls for all 3 rules
    execaMock.mockResolvedValue({ stdout: '' });

    await configureFirewall();

    const enableCall = execaMock.mock.calls.find((c) => c[0] === 'ufw' && c[1].includes('enable'));
    expect(enableCall).toBeDefined();
    expect(enableCall![1]).toEqual(['--force', 'enable']);
  });
});

// ── configureFirewall (firewalld) ─────────────────────────────────────────────

describe('configureFirewall — firewalld', () => {
  function setupFirewalld() {
    isCommandAvailableMock.mockResolvedValueOnce(false); // ufw absent
    isCommandAvailableMock.mockResolvedValueOnce(true); // firewall-cmd present
  }

  it('adds only missing services and reloads', async () => {
    setupFirewalld();
    // getFirewalldServices → only ssh present
    execaMock.mockResolvedValueOnce({ stdout: 'ssh' });
    // add http
    execaMock.mockResolvedValueOnce({ stdout: '' });
    // add https
    execaMock.mockResolvedValueOnce({ stdout: '' });
    // reload
    execaMock.mockResolvedValueOnce({ stdout: 'success' });

    await configureFirewall();

    const addCalls = execaMock.mock.calls.filter(
      (c) => c[0] === 'firewall-cmd' && c[1].some((a: string) => a.startsWith('--add-service'))
    );
    expect(addCalls).toHaveLength(2);
    expect(addCalls[0][1]).toContain('--add-service=http');
    expect(addCalls[1][1]).toContain('--add-service=https');

    const reloadCall = execaMock.mock.calls.find(
      (c) => c[0] === 'firewall-cmd' && c[1].includes('--reload')
    );
    expect(reloadCall).toBeDefined();
  });

  it('skips all add calls and reload when all services already present', async () => {
    setupFirewalld();
    // All three services already active
    execaMock.mockResolvedValueOnce({ stdout: 'ssh http https' });

    await configureFirewall();

    // Only the list-services call should have been made
    expect(execaMock).toHaveBeenCalledTimes(1);
    const reloadCall = execaMock.mock.calls.find(
      (c) => c[0] === 'firewall-cmd' && c[1].includes('--reload')
    );
    expect(reloadCall).toBeUndefined();
  });
});

// ── configureFirewall (none) ──────────────────────────────────────────────────

describe('configureFirewall — no firewall', () => {
  it('does nothing and logs a warning', async () => {
    isCommandAvailableMock.mockResolvedValue(false);
    await configureFirewall(); // should not throw
    expect(execaMock).not.toHaveBeenCalled();
  });
});

// ── isPortOpen ────────────────────────────────────────────────────────────────

describe('isPortOpen', () => {
  it('returns true when the port appears in ss output', async () => {
    execaMock.mockResolvedValueOnce({ stdout: SS_OUTPUT });
    expect(await isPortOpen(80)).toBe(true);
  });

  it('returns true for port 22 (SSH)', async () => {
    execaMock.mockResolvedValueOnce({ stdout: SS_OUTPUT });
    expect(await isPortOpen(22)).toBe(true);
  });

  it('returns false when the port is not in ss output', async () => {
    execaMock.mockResolvedValueOnce({ stdout: SS_OUTPUT });
    expect(await isPortOpen(8080)).toBe(false);
  });

  it('returns false when ss throws', async () => {
    execaMock.mockRejectedValueOnce(new Error('ss: command not found'));
    expect(await isPortOpen(80)).toBe(false);
  });
});

// ── listeningPorts ────────────────────────────────────────────────────────────

describe('listeningPorts', () => {
  it('returns all listening ports sorted numerically', async () => {
    execaMock.mockResolvedValueOnce({ stdout: SS_OUTPUT });
    const ports = await listeningPorts();
    expect(ports).toEqual([22, 80, 443, 3000]);
  });

  it('returns empty array when ss is not available', async () => {
    execaMock.mockRejectedValueOnce(new Error('not found'));
    expect(await listeningPorts()).toEqual([]);
  });
});

// ── getFirewallStatus (ufw) ───────────────────────────────────────────────────

describe('getFirewallStatus — ufw', () => {
  it('returns correct status when ufw is active and all rules present', async () => {
    isCommandAvailableMock.mockResolvedValueOnce(true); // detectFirewall → ufw

    // getUfwStatusOutput (for active + openServices)
    execaMock.mockResolvedValueOnce({ stdout: UFW_STATUS_ACTIVE_ALL });
    // listeningPorts
    execaMock.mockResolvedValueOnce({ stdout: SS_OUTPUT });

    const status = await getFirewallStatus();
    expect(status.type).toBe('ufw');
    expect(status.active).toBe(true);
    expect(status.openServices).toEqual(['OpenSSH', 'Nginx HTTP', 'Nginx Full']);
    expect(status.openPorts).toContain(80);
    expect(status.openPorts).toContain(443);
  });

  it('reports inactive when ufw is not enabled', async () => {
    isCommandAvailableMock.mockResolvedValueOnce(true);
    execaMock.mockResolvedValueOnce({ stdout: UFW_STATUS_INACTIVE });
    execaMock.mockResolvedValueOnce({ stdout: SS_OUTPUT });

    const status = await getFirewallStatus();
    expect(status.active).toBe(false);
    expect(status.openServices).toEqual([]);
  });
});

// ── getFirewallStatus (none) ──────────────────────────────────────────────────

describe('getFirewallStatus — none', () => {
  it('returns type none with empty services when no firewall found', async () => {
    isCommandAvailableMock.mockResolvedValue(false);
    execaMock.mockResolvedValueOnce({ stdout: SS_OUTPUT });

    const status = await getFirewallStatus();
    expect(status.type).toBe('none');
    expect(status.active).toBe(false);
    expect(status.openServices).toEqual([]);
  });
});
