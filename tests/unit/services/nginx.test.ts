import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mock fs-extra ─────────────────────────────────────────────────────────────
const fsMock = {
  pathExists: vi.fn(),
  ensureDir: vi.fn().mockResolvedValue(undefined),
  outputFile: vi.fn().mockResolvedValue(undefined),
  symlink: vi.fn().mockResolvedValue(undefined),
  remove: vi.fn().mockResolvedValue(undefined),
  lstat: vi.fn(),
  copy: vi.fn().mockResolvedValue(undefined),
  readFile: vi.fn(),
  writeFile: vi.fn().mockResolvedValue(undefined),
};

vi.mock('fs-extra', () => ({ default: fsMock }));

// ── Mock execa ────────────────────────────────────────────────────────────────
const execaMock = vi.fn();
vi.mock('execa', () => ({ execa: execaMock }));

// ── Mock logger ───────────────────────────────────────────────────────────────
vi.mock('../../../src/utils/logger.js', () => ({
  logger: { success: vi.fn(), warn: vi.fn(), debug: vi.fn(), step: vi.fn(), error: vi.fn() },
}));

const {
  configPath,
  symlinkPath,
  configExists,
  symlinkExists,
  createNginxConfig,
  enableSite,
  disableSite,
  removeNginxConfig,
  updateProxyPort,
  testNginx,
  reloadNginx,
  isNginxRunning,
} = await import('../../../src/services/nginx.js');

beforeEach(() => vi.clearAllMocks());

// ─── Path helpers ─────────────────────────────────────────────────────────────
describe('configPath / symlinkPath', () => {
  it('returns the sites-available path', () => {
    expect(configPath('example.com')).toBe('/etc/nginx/sites-available/example.com');
  });

  it('returns the sites-enabled path', () => {
    expect(symlinkPath('example.com')).toBe('/etc/nginx/sites-enabled/example.com');
  });
});

// ─── configExists / symlinkExists ────────────────────────────────────────────
describe('configExists', () => {
  it('returns true when file exists', async () => {
    fsMock.pathExists.mockResolvedValue(true);
    expect(await configExists('example.com')).toBe(true);
  });

  it('returns false when file missing', async () => {
    fsMock.pathExists.mockResolvedValue(false);
    expect(await configExists('example.com')).toBe(false);
  });
});

describe('symlinkExists', () => {
  it('returns true when symlink exists', async () => {
    fsMock.pathExists.mockResolvedValue(true);
    expect(await symlinkExists('example.com')).toBe(true);
  });
});

// ─── createNginxConfig ────────────────────────────────────────────────────────
describe('createNginxConfig', () => {
  it('creates config file when none exists', async () => {
    fsMock.pathExists.mockResolvedValue(false);
    await createNginxConfig({ domain: 'example.com', port: 3000, includeWww: true, ssl: false });
    expect(fsMock.outputFile).toHaveBeenCalledOnce();
    const [writtenPath, content] = fsMock.outputFile.mock.calls[0] as [string, string];
    expect(writtenPath).toContain('example.com');
    expect(content).toContain('proxy_pass http://localhost:3000');
    expect(content).toContain('server_name example.com www.example.com');
  });

  it('excludes www when includeWww is false', async () => {
    fsMock.pathExists.mockResolvedValue(false);
    await createNginxConfig({ domain: 'example.com', port: 3000, includeWww: false, ssl: false });
    const [, content] = fsMock.outputFile.mock.calls[0] as [string, string];
    expect(content).not.toContain('www.example.com');
  });

  it('throws DUPLICATE_DOMAIN when config already exists', async () => {
    fsMock.pathExists.mockResolvedValue(true);
    await expect(
      createNginxConfig({ domain: 'example.com', port: 3000, includeWww: true, ssl: false })
    ).rejects.toMatchObject({ code: 'DUPLICATE_DOMAIN' });
  });
});

// ─── enableSite ───────────────────────────────────────────────────────────────
describe('enableSite', () => {
  it('creates symlink when config exists and no existing link', async () => {
    // pathExists called twice: src check, dest check
    fsMock.pathExists
      .mockResolvedValueOnce(true) // src exists
      .mockResolvedValueOnce(false); // dest does not exist
    fsMock.lstat.mockRejectedValue(new Error('ENOENT'));
    await enableSite('example.com');
    expect(fsMock.symlink).toHaveBeenCalledOnce();
  });

  it('replaces existing symlink', async () => {
    // pathExists called twice: src check, dest check
    fsMock.pathExists
      .mockResolvedValueOnce(true) // src exists
      .mockResolvedValueOnce(true); // dest exists → will be removed
    await enableSite('example.com');
    expect(fsMock.remove).toHaveBeenCalledOnce();
    expect(fsMock.symlink).toHaveBeenCalledOnce();
  });

  it('throws when config file is missing', async () => {
    // pathExists called once: src check returns false immediately
    fsMock.pathExists.mockResolvedValueOnce(false);
    await expect(enableSite('missing.com')).rejects.toThrow('config not found');
  });
});

// ─── disableSite ──────────────────────────────────────────────────────────────
describe('disableSite', () => {
  it('removes the symlink when it exists', async () => {
    fsMock.pathExists.mockResolvedValue(true);
    await disableSite('example.com');
    expect(fsMock.remove).toHaveBeenCalledOnce();
  });

  it('is a no-op when symlink does not exist', async () => {
    fsMock.pathExists.mockResolvedValue(false);
    fsMock.lstat.mockRejectedValue(new Error('ENOENT'));
    await disableSite('example.com');
    expect(fsMock.remove).not.toHaveBeenCalled();
  });
});

// ─── removeNginxConfig ───────────────────────────────────────────────────────
describe('removeNginxConfig', () => {
  it('disables site and removes config file, creating a backup', async () => {
    // disableSite: pathExists(symlink) = true → removes it
    // removeNginxConfig: pathExists(conf) = true → backup then remove
    fsMock.pathExists
      .mockResolvedValueOnce(true) // disableSite: symlink exists
      .mockResolvedValueOnce(true) // conf exists for backup check
      .mockResolvedValueOnce(true); // conf exists for removal check
    await removeNginxConfig('example.com');
    expect(fsMock.remove).toHaveBeenCalledTimes(2); // symlink + conf
    expect(fsMock.copy).toHaveBeenCalledOnce(); // backup
  });
});

// ─── updateProxyPort ─────────────────────────────────────────────────────────
describe('updateProxyPort', () => {
  it('replaces proxy port in config and backs up', async () => {
    fsMock.pathExists.mockResolvedValue(true);
    fsMock.readFile.mockResolvedValue('server {\n    proxy_pass http://localhost:3000;\n}');
    await updateProxyPort('example.com', 5000);
    const [, written] = fsMock.writeFile.mock.calls[0] as [string, string];
    expect(written).toContain('proxy_pass http://localhost:5000;');
    expect(written).not.toContain(':3000');
    expect(fsMock.copy).toHaveBeenCalledOnce(); // backup taken
  });

  it('throws when config is missing', async () => {
    fsMock.pathExists.mockResolvedValue(false);
    await expect(updateProxyPort('missing.com', 5000)).rejects.toThrow('Nginx config not found');
  });

  it('throws when no proxy_pass directive found', async () => {
    fsMock.pathExists.mockResolvedValue(true);
    fsMock.readFile.mockResolvedValue('server { listen 80; }');
    await expect(updateProxyPort('example.com', 5000)).rejects.toThrow('proxy_pass');
  });
});

// ─── testNginx ───────────────────────────────────────────────────────────────
describe('testNginx', () => {
  it('resolves when nginx -t succeeds', async () => {
    execaMock.mockResolvedValue({ all: '' });
    await expect(testNginx()).resolves.toBeUndefined();
  });

  it('throws with nginx output when nginx -t fails', async () => {
    execaMock.mockRejectedValue({ all: 'nginx: [emerg] unknown directive' });
    await expect(testNginx()).rejects.toThrow('nginx: [emerg]');
  });
});

// ─── reloadNginx ─────────────────────────────────────────────────────────────
describe('reloadNginx', () => {
  it('tests then reloads by default', async () => {
    execaMock.mockResolvedValue({ all: '', stdout: '' });
    await reloadNginx();
    expect(execaMock).toHaveBeenCalledTimes(2); // nginx -t, systemctl reload
  });

  it('skips test when skipTest=true', async () => {
    execaMock.mockResolvedValue({ stdout: '' });
    await reloadNginx(true);
    expect(execaMock).toHaveBeenCalledTimes(1); // only systemctl reload
  });

  it('throws when systemctl reload fails', async () => {
    execaMock
      .mockResolvedValueOnce({ all: '' }) // nginx -t
      .mockRejectedValueOnce(new Error('failed')); // systemctl reload
    await expect(reloadNginx()).rejects.toThrow('Failed to reload nginx');
  });
});

// ─── isNginxRunning ──────────────────────────────────────────────────────────
describe('isNginxRunning', () => {
  it('returns true when systemctl reports active', async () => {
    execaMock.mockResolvedValue({ stdout: 'active' });
    expect(await isNginxRunning()).toBe(true);
  });

  it('returns false when systemctl reports inactive', async () => {
    execaMock.mockResolvedValue({ stdout: 'inactive' });
    expect(await isNginxRunning()).toBe(false);
  });

  it('returns false when systemctl throws', async () => {
    execaMock.mockRejectedValue(new Error('not found'));
    expect(await isNginxRunning()).toBe(false);
  });
});
