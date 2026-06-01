import { describe, it, expect, vi, afterEach } from 'vitest';

// Mock execa before importing the module under test
vi.mock('execa', () => ({
  execa: vi.fn(),
}));

// Mock logger to suppress output during tests
vi.mock('../../../src/utils/logger.js', () => ({
  logger: { warn: vi.fn(), debug: vi.fn(), step: vi.fn(), success: vi.fn() },
}));

const { execa } = await import('execa');
const { detectSystem, getOS, getPackageManager, isRoot, _resetSystemCache } =
  await import('../../../src/services/system.js');

const mockExeca = vi.mocked(execa);

afterEach(() => {
  _resetSystemCache();
  vi.clearAllMocks();
});

describe('isRoot', () => {
  it('returns true when uid is 0', () => {
    vi.spyOn(process, 'getuid').mockReturnValue(0);
    expect(isRoot()).toBe(true);
  });

  it('returns false when uid is non-zero', () => {
    vi.spyOn(process, 'getuid').mockReturnValue(1000);
    expect(isRoot()).toBe(false);
  });
});

describe('detectSystem', () => {
  it('detects Ubuntu with apt', async () => {
    mockExeca.mockResolvedValueOnce({ stdout: 'ID=ubuntu\nNAME="Ubuntu"' } as never);
    const info = await detectSystem();
    expect(info.os).toBe('ubuntu');
    expect(info.packageManager).toBe('apt');
  });

  it('detects Debian with apt', async () => {
    mockExeca.mockResolvedValueOnce({ stdout: 'ID=debian\nNAME="Debian"' } as never);
    const info = await detectSystem();
    expect(info.os).toBe('debian');
    expect(info.packageManager).toBe('apt');
  });

  it('detects Fedora with dnf', async () => {
    mockExeca.mockResolvedValueOnce({ stdout: 'ID=fedora\nNAME="Fedora"' } as never);
    const info = await detectSystem();
    expect(info.os).toBe('fedora');
    expect(info.packageManager).toBe('dnf');
  });

  it('detects CentOS with yum', async () => {
    mockExeca.mockResolvedValueOnce({ stdout: 'ID=centos\nNAME="CentOS"' } as never);
    const info = await detectSystem();
    expect(info.os).toBe('centos');
    expect(info.packageManager).toBe('yum');
  });

  it('detects RHEL with yum', async () => {
    mockExeca.mockResolvedValueOnce({ stdout: 'ID=rhel\nNAME="Red Hat"' } as never);
    const info = await detectSystem();
    expect(info.os).toBe('centos');
    expect(info.packageManager).toBe('yum');
  });

  it('falls back to unknown/apt for unrecognised OS', async () => {
    mockExeca.mockResolvedValueOnce({ stdout: 'ID=arch\nNAME="Arch Linux"' } as never);
    const info = await detectSystem();
    expect(info.os).toBe('unknown');
    expect(info.packageManager).toBe('apt');
  });

  it('falls back gracefully when /etc/os-release is unreadable', async () => {
    mockExeca.mockRejectedValueOnce(new Error('ENOENT'));
    const info = await detectSystem();
    expect(info.os).toBe('unknown');
    expect(info.packageManager).toBe('apt');
  });

  it('caches result and only reads os-release once', async () => {
    mockExeca.mockResolvedValue({ stdout: 'ID=ubuntu' } as never);
    await detectSystem();
    await detectSystem();
    expect(mockExeca).toHaveBeenCalledTimes(1);
  });

  it('includes isRoot in returned struct', async () => {
    vi.spyOn(process, 'getuid').mockReturnValue(0);
    mockExeca.mockResolvedValueOnce({ stdout: 'ID=ubuntu' } as never);
    const info = await detectSystem();
    expect(info.isRoot).toBe(true);
  });
});

describe('getOS', () => {
  it('returns OS string', async () => {
    mockExeca.mockResolvedValueOnce({ stdout: 'ID=debian' } as never);
    expect(await getOS()).toBe('debian');
  });
});

describe('getPackageManager', () => {
  it('returns package manager string', async () => {
    mockExeca.mockResolvedValueOnce({ stdout: 'ID=fedora' } as never);
    expect(await getPackageManager()).toBe('dnf');
  });
});
