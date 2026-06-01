# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.0.1] - 2026-06-01

### Fixed
- `ndm update-port` and `ndm remove` now validate the domain argument against the same rules as `ndm create` (prevents path traversal via raw CLI arguments)
- `ndm update-port`: nginx config is rolled back to its pre-update state when `nginx -t` or `nginx reload` fails after the port change
- `ndm remove`: nginx config and symlink are restored when `nginx -t` or `nginx reload` fails after config deletion
- `ndm doctor --fix` no longer calls `systemctl` directly; delegates to `enableNginxService()` in the nginx service layer
- Removed unused `symlinkExists` import from `ndm create`

### Changed
- `updateProxyPort()` in nginx service now returns the backup path (`string | null`) for caller-side rollback
- `removeNginxConfig()` in nginx service now returns the backup path (`string | null`) for caller-side rollback
- `ndm update-port` now uses `updatePort()` from the storage service (consistent ISO timestamp in `updatedAt`)
- New exports added to nginx service: `restoreNginxConfig()`, `enableNginxService()`
- Storage service: `updateDomain()` and `updatePort()` write a full ISO 8601 timestamp to `updatedAt`

## [1.0.0] - 2026-05-31

### Added
- `ndm create` — interactive Nginx reverse proxy setup with optional SSL
- `ndm remove <domain>` — remove config, symlink, and optionally SSL certificate
- `ndm update-port <domain> <port>` — update proxy port and reload Nginx
- `ndm status <domain>` — show domain status, SSL expiry, Nginx state
- `ndm list` — table view of all managed domains
- `ndm doctor [--fix]` — system health check with optional auto-repair
- `ndm bootstrap` — one-command fresh VPS setup (nginx, certbot, ufw)
- `ndm ssl-renew [--dry-run]` — renew all SSL certificates via certbot
- Persistent metadata storage at `/var/lib/ndm/domains.json`
- UFW and firewalld support
- Rollback on failure for all write operations
- Ubuntu, Debian, Fedora, CentOS/RHEL support
- `NDM_DEBUG=1` environment variable for verbose logging
