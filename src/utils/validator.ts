const DOMAIN_REGEX = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/i;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidDomain(domain: string): boolean {
  return DOMAIN_REGEX.test(domain);
}

export function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

export function isValidEmail(email: string): boolean {
  return EMAIL_REGEX.test(email);
}

export function parsePort(input: string): number | null {
  const port = parseInt(input, 10);
  return isValidPort(port) ? port : null;
}
