import { describe, it, expect } from 'vitest';
import {
  isValidDomain,
  isValidPort,
  isValidEmail,
  parsePort,
} from '../../../src/utils/validator.js';

describe('isValidDomain', () => {
  it('accepts a standard domain', () => {
    expect(isValidDomain('example.com')).toBe(true);
  });

  it('accepts a subdomain', () => {
    expect(isValidDomain('app.example.com')).toBe(true);
  });

  it('accepts a domain with hyphens', () => {
    expect(isValidDomain('my-app.example.co.uk')).toBe(true);
  });

  it('rejects a bare hostname', () => {
    expect(isValidDomain('localhost')).toBe(false);
  });

  it('rejects an IP address', () => {
    expect(isValidDomain('192.168.1.1')).toBe(false);
  });

  it('rejects empty string', () => {
    expect(isValidDomain('')).toBe(false);
  });

  it('rejects domain with leading hyphen', () => {
    expect(isValidDomain('-example.com')).toBe(false);
  });
});

describe('isValidPort', () => {
  it('accepts port 80', () => {
    expect(isValidPort(80)).toBe(true);
  });

  it('accepts port 3000', () => {
    expect(isValidPort(3000)).toBe(true);
  });

  it('accepts port 65535', () => {
    expect(isValidPort(65535)).toBe(true);
  });

  it('accepts port 1', () => {
    expect(isValidPort(1)).toBe(true);
  });

  it('rejects port 0', () => {
    expect(isValidPort(0)).toBe(false);
  });

  it('rejects port 65536', () => {
    expect(isValidPort(65536)).toBe(false);
  });

  it('rejects negative port', () => {
    expect(isValidPort(-1)).toBe(false);
  });

  it('rejects non-integer', () => {
    expect(isValidPort(3000.5)).toBe(false);
  });
});

describe('isValidEmail', () => {
  it('accepts a standard email', () => {
    expect(isValidEmail('admin@example.com')).toBe(true);
  });

  it('accepts an email with plus sign', () => {
    expect(isValidEmail('user+tag@example.org')).toBe(true);
  });

  it('rejects missing @', () => {
    expect(isValidEmail('notanemail')).toBe(false);
  });

  it('rejects missing domain', () => {
    expect(isValidEmail('user@')).toBe(false);
  });

  it('rejects empty string', () => {
    expect(isValidEmail('')).toBe(false);
  });
});

describe('parsePort', () => {
  it('returns number for valid port string', () => {
    expect(parsePort('3000')).toBe(3000);
  });

  it('returns null for invalid port string', () => {
    expect(parsePort('99999')).toBeNull();
  });

  it('returns null for non-numeric string', () => {
    expect(parsePort('abc')).toBeNull();
  });
});
