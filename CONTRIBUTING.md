# Contributing to nginx-domain-manager

Thank you for your interest in contributing!

## Getting Started

1. **Fork** the repository and clone your fork.
2. Install dependencies:
   ```bash
   npm install
   ```
3. Build the project:
   ```bash
   npm run build
   ```
4. Run tests:
   ```bash
   npm test
   ```

## Development Workflow

- All source code is in `src/` (TypeScript strict mode).
- Tests live in `tests/unit/`.
- Use `npm run dev` to run the CLI without building.
- Run `npm run lint` and `npm run format:check` before submitting.

## Pull Request Guidelines

- One feature or fix per PR.
- Write or update tests for any changed behaviour.
- Follow the existing code style (Prettier + ESLint enforce this).
- Add an entry to `CHANGELOG.md` under `[Unreleased]`.
- Keep PRs focused — avoid unrelated refactors.

## Commit Messages

Use [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add ndm logs command
fix: handle certbot timeout gracefully
docs: update README with new bootstrap steps
chore: upgrade execa to v9
```

## Reporting Issues

- Search existing issues before opening a new one.
- Include: OS version, Node.js version, ndm version, full error output.
- Run `ndm doctor` and paste the output.

## Code of Conduct

Be respectful and constructive. This project follows the
[Contributor Covenant](https://www.contributor-covenant.org/) v2.1.
