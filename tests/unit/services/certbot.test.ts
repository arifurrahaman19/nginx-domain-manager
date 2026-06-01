import { describe, it, expect, vi, beforeEach } from 'vitest';

// ── Mock execa ────────────────────────────────────────────────────────────────
const execaMock = vi.fn();
vi.mock('execa', () => ({ execa: execaMock }));

// ── Mock logger ───────────────────────────────────────────────────────────────
vi.mock('../../../src/utils/logger.js', () => ({
  logger: { success: vi.fn(), warn: vi.fn(), debug: vi.fn(), step: vi.fn(), error: vi.fn() },
}));

// ── Lazy-import so mocks are in place first ───────────────────────────────────
const {
  installCertificate,
  getCertificateInfo,
  listCertificates,
  getCertificateExpiry,
  isCertificateValid,
  renewCertificates,
  revokeCertificate,
} = await import('../../../src/services/certbot.js');

// ── Fixtures ──────────────────────────────────────────────────────────────────

const CERT_OUTPUT_SINGLE = `
Found the following certs:
  Certificate Name: example.com
    Serial Number: abc123
    Key Type: RSA
    Domains: example.com www.example.com
    Expiry Date: 2026-09-01 12:00:00+00:00 (VALID: 89 days)
    Certificate Path: /etc/letsencrypt/live/example.com/fullchain.pem
    Private Key Path: /etc/letsencrypt/live/example.com/privkey.pem
`;

const CERT_OUTPUT_EXPIRING = `
Found the following certs:
  Certificate Name: soon.com
    Domains: soon.com
    Expiry Date: 2026-06-15 12:00:00+00:00 (VALID: 15 days)
    Certificate Path: /etc/letsencrypt/live/soon.com/fullchain.pem
    Private Key Path: /etc/letsencrypt/live/soon.com/privkey.pem
`;

const CERT_OUTPUT_EXPIRED = `
Found the following certs:
  Certificate Name: old.com
    Domains: old.com
    Expiry Date: 2026-05-01 12:00:00+00:00 (INVALID: -30 days)
    Certificate Path: /etc/letsencrypt/live/old.com/fullchain.pem
    Private Key Path: /etc/letsencrypt/live/old.com/privkey.pem
`;

const CERT_OUTPUT_MULTI = `
Found the following certs:
  Certificate Name: example.com
    Domains: example.com www.example.com
    Expiry Date: 2026-09-01 12:00:00+00:00 (VALID: 89 days)
    Certificate Path: /etc/letsencrypt/live/example.com/fullchain.pem
    Private Key Path: /etc/letsencrypt/live/example.com/privkey.pem
  Certificate Name: another.com
    Domains: another.com
    Expiry Date: 2026-07-10 12:00:00+00:00 (VALID: 40 days)
    Certificate Path: /etc/letsencrypt/live/another.com/fullchain.pem
    Private Key Path: /etc/letsencrypt/live/another.com/privkey.pem
`;

const RENEWAL_SUCCESS_OUTPUT = `
Saving debug log to /var/log/letsencrypt/letsencrypt.log
- - - - -
Processing /etc/letsencrypt/renewal/example.com.conf
- - - - -
Renewing an existing certificate for example.com
Successfully deployed certificate for example.com to /etc/nginx/sites-enabled/example.com

- - - - -
Congratulations, all renewals succeeded:
  /etc/letsencrypt/live/example.com/fullchain.pem (success)
- - - - -
`;

const RENEWAL_SKIPPED_OUTPUT = `
- - - - -
Processing /etc/letsencrypt/renewal/example.com.conf
- - - - -
Certificate not yet due for renewal
- - - - -
No renewals were attempted.
- - - - -
`;

// ─────────────────────────────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks();
});

// ── getCertificateInfo ────────────────────────────────────────────────────────

describe('getCertificateInfo', () => {
  it('returns structured info for a valid cert', async () => {
    execaMock.mockResolvedValueOnce({ stdout: CERT_OUTPUT_SINGLE, exitCode: 0 });
    const info = await getCertificateInfo('example.com');
    expect(info).not.toBeNull();
    expect(info!.name).toBe('example.com');
    expect(info!.domains).toEqual(['example.com', 'www.example.com']);
    expect(info!.daysRemaining).toBe(89);
    expect(info!.isValid).toBe(true);
    expect(info!.isExpiringSoon).toBe(false);
    expect(info!.expiryDate).toBe('2026-09-01 12:00:00+00:00');
  });

  it('marks certificate as expiring soon when <= 30 days remain', async () => {
    execaMock.mockResolvedValueOnce({ stdout: CERT_OUTPUT_EXPIRING, exitCode: 0 });
    const info = await getCertificateInfo('soon.com');
    expect(info).not.toBeNull();
    expect(info!.daysRemaining).toBe(15);
    expect(info!.isValid).toBe(true);
    expect(info!.isExpiringSoon).toBe(true);
  });

  it('marks certificate as invalid when days are negative', async () => {
    execaMock.mockResolvedValueOnce({ stdout: CERT_OUTPUT_EXPIRED, exitCode: 0 });
    const info = await getCertificateInfo('old.com');
    expect(info).not.toBeNull();
    expect(info!.daysRemaining).toBe(-30);
    expect(info!.isValid).toBe(false);
    expect(info!.isExpiringSoon).toBe(false);
  });

  it('returns null when certbot throws (not installed or cert missing)', async () => {
    execaMock.mockRejectedValueOnce(new Error('certbot: command not found'));
    const info = await getCertificateInfo('missing.com');
    expect(info).toBeNull();
  });
});

// ── listCertificates ──────────────────────────────────────────────────────────

describe('listCertificates', () => {
  it('returns all certificates from certbot output', async () => {
    execaMock.mockResolvedValueOnce({ stdout: CERT_OUTPUT_MULTI, exitCode: 0 });
    const certs = await listCertificates();
    expect(certs).toHaveLength(2);
    expect(certs[0].name).toBe('example.com');
    expect(certs[0].domains).toEqual(['example.com', 'www.example.com']);
    expect(certs[1].name).toBe('another.com');
    expect(certs[1].daysRemaining).toBe(40);
  });

  it('returns empty array when no certificates are found', async () => {
    execaMock.mockResolvedValueOnce({ stdout: 'No certificates found.', exitCode: 0 });
    const certs = await listCertificates();
    expect(certs).toEqual([]);
  });

  it('returns empty array when certbot is not available', async () => {
    execaMock.mockRejectedValueOnce(new Error('certbot not found'));
    const certs = await listCertificates();
    expect(certs).toEqual([]);
  });
});

// ── getCertificateExpiry ──────────────────────────────────────────────────────

describe('getCertificateExpiry', () => {
  it('returns the expiry date string for a known domain', async () => {
    execaMock.mockResolvedValueOnce({ stdout: CERT_OUTPUT_SINGLE, exitCode: 0 });
    const expiry = await getCertificateExpiry('example.com');
    expect(expiry).toBe('2026-09-01 12:00:00+00:00');
  });

  it('returns fallback string when cert is not found', async () => {
    execaMock.mockRejectedValueOnce(new Error('not found'));
    const expiry = await getCertificateExpiry('none.com');
    expect(expiry).toBe('No certificate found');
  });
});

// ── isCertificateValid ────────────────────────────────────────────────────────

describe('isCertificateValid', () => {
  it('returns true for a valid certificate', async () => {
    execaMock.mockResolvedValueOnce({ stdout: CERT_OUTPUT_SINGLE, exitCode: 0 });
    expect(await isCertificateValid('example.com')).toBe(true);
  });

  it('returns false for an expired certificate', async () => {
    execaMock.mockResolvedValueOnce({ stdout: CERT_OUTPUT_EXPIRED, exitCode: 0 });
    expect(await isCertificateValid('old.com')).toBe(false);
  });

  it('returns false when certbot throws', async () => {
    execaMock.mockRejectedValueOnce(new Error('command not found'));
    expect(await isCertificateValid('missing.com')).toBe(false);
  });
});

// ── renewCertificates ─────────────────────────────────────────────────────────

describe('renewCertificates', () => {
  it('returns correct summary for successful renewal', async () => {
    execaMock.mockResolvedValueOnce({
      exitCode: 0,
      all: RENEWAL_SUCCESS_OUTPUT,
    });
    const summary = await renewCertificates(false);
    expect(summary.dryRun).toBe(false);
    expect(summary.renewed).toBe(1);
    expect(summary.skipped).toBe(0);
    expect(summary.failed).toBe(0);
  });

  it('returns correct summary when no certs are due for renewal', async () => {
    execaMock.mockResolvedValueOnce({
      exitCode: 0,
      all: RENEWAL_SKIPPED_OUTPUT,
    });
    const summary = await renewCertificates(false);
    expect(summary.renewed).toBe(0);
    expect(summary.skipped).toBe(1);
  });

  it('sets dryRun flag correctly in summary', async () => {
    execaMock.mockResolvedValueOnce({ exitCode: 0, all: RENEWAL_SKIPPED_OUTPUT });
    const summary = await renewCertificates(true);
    expect(summary.dryRun).toBe(true);
    // Verify --dry-run was passed as an argument
    expect(execaMock).toHaveBeenCalledWith('certbot', ['renew', '--dry-run'], expect.any(Object));
  });

  it('throws when certbot exits non-zero in non-dry-run mode', async () => {
    execaMock.mockResolvedValueOnce({ exitCode: 1, all: 'Some error output' });
    await expect(renewCertificates(false)).rejects.toThrow('certbot renew exited with code 1');
  });
});

// ── installCertificate ────────────────────────────────────────────────────────

describe('installCertificate', () => {
  it('installs cert with www when includeWww is true', async () => {
    // certbot install call
    execaMock.mockResolvedValueOnce({ exitCode: 0 });
    // post-install getCertificateInfo call
    execaMock.mockResolvedValueOnce({ stdout: CERT_OUTPUT_SINGLE, exitCode: 0 });

    await expect(
      installCertificate({ domain: 'example.com', email: 'admin@example.com', includeWww: true })
    ).resolves.toBeUndefined();

    expect(execaMock).toHaveBeenNthCalledWith(
      1,
      'certbot',
      expect.arrayContaining(['-d', 'example.com', '-d', 'www.example.com']),
      expect.any(Object)
    );
  });

  it('installs cert without www when includeWww is false', async () => {
    execaMock.mockResolvedValueOnce({ exitCode: 0 });
    execaMock.mockResolvedValueOnce({ stdout: CERT_OUTPUT_SINGLE, exitCode: 0 });

    await installCertificate({
      domain: 'example.com',
      email: 'admin@example.com',
      includeWww: false,
    });

    const callArgs = execaMock.mock.calls[0][1] as string[];
    // Should have one -d flag (the apex domain only), not two
    const dFlags = callArgs.filter((a) => a === '-d');
    expect(dFlags).toHaveLength(1);
  });

  it('throws when post-install verification finds no certificate', async () => {
    execaMock.mockResolvedValueOnce({ exitCode: 0 }); // certbot install succeeds
    execaMock.mockRejectedValueOnce(new Error('cert not found')); // getCertificateInfo fails

    await expect(
      installCertificate({ domain: 'example.com', email: 'admin@example.com', includeWww: false })
    ).rejects.toThrow('certbot cannot find the certificate');
  });
});

// ── revokeCertificate ─────────────────────────────────────────────────────────

describe('revokeCertificate', () => {
  it('calls certbot delete with the correct cert name', async () => {
    execaMock.mockResolvedValueOnce({ exitCode: 0 });
    await revokeCertificate('example.com');
    expect(execaMock).toHaveBeenCalledWith(
      'certbot',
      ['delete', '--cert-name', 'example.com', '--non-interactive'],
      expect.any(Object)
    );
  });

  it('propagates errors from certbot delete', async () => {
    execaMock.mockRejectedValueOnce(new Error('certbot delete failed'));
    await expect(revokeCertificate('example.com')).rejects.toThrow('certbot delete failed');
  });
});
