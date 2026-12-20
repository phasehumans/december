# AGENTS.md

## Agent skills

### Issue tracker

Issues and PRDs for this repo live as GitHub issues (`phasehumans/december`). See `docs/agents/issue-tracker.md`.

### Triage labels

Uses canonical triage label vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout (`GLOSSARY.md` + `docs/adr/` at repo root). See `docs/agents/domain.md`.

### Writing style

Writing or editing docs, blogs, legal pages, or landing page copy follows Simplified Technical English. See `docs/agents/writing-style.md`.

## Server Module Architecture & Service Standards

Reference gold standard modules: `auth`, `notification`, `session`.

- **File Responsibility Separation**:
    - `<module>.routes.ts`: Defines Express routes delegating to controller functions (`export default <module>Router`).
    - `<module>.controller.ts`: Handles HTTP requests using `asyncHandler`, parses validation schemas via Zod (`.parse()`), and returns `sendSuccess(res, message, data, status)` or throws `AppError(message, status)`. Exports `<module>Controller` object.
    - `<module>.service.ts`: Business logic functions. Exports `<module>Service` object.
    - `<module>.repository.ts`: Database / Prisma queries. Exports `<module>Repository` object.
    - `<module>.schema.ts`: Zod request validation schemas.
    - `<module>.types.ts`: Centralized TypeScript interfaces and types.
    - `<module>.utils.ts`: Module helper functions.

- **Service Layer Rules**:
    - **Arrow Functions**: All service functions must be declared as private `const functionName = async (data: TypeName) => { ... }` arrow functions.
    - **Single Parameter & Destructuring**: Service functions accept a single typed `data` object parameter and destructure its fields on the **first line** inside the function body (`const { prop1, prop2 } = data`).
    - **Type Centralization**: Service parameter types and interfaces must be defined in `<module>.types.ts` and imported into `<module>.service.ts`.
    - **Singleton Export**: Individual service functions must not be exported directly. Export exclusively via a single object at the end of the file (`export const <module>Service = { ... }`).

## Testing & Environment

- **Test Environment & DB Setup**: Tests run against `.env.test`.
- **Database Migrations for Tests**: Before running integration or server tests against the test database, deploy test migrations:
    ```bash
    bun --cwd packages/database db:migrate:test
    ```
- **No Redundant Test Runs**: Do not run test suites or typechecks on minor copy/UI tweaks or during back-and-forth discussions. Keep iteration fast and run tests only when completing a feature or when explicitly requested by the user.

## Code Quality & Linting Standards

- **No Empty Catch Blocks**: Never leave catch blocks empty (`catch (e) {}`). Always include a descriptive comment explaining why the error is ignored (e.g. `// Intentionally swallowed: fallback handled`), or log/handle the error.
- **No `require()` Imports**: Never use CommonJS `require()`. Always use top-level ES module `import` statements (`import ... from '...'`).
- **Scoped Switch Cases**: Always enclose `case` blocks in curly braces `{ ... }` when declaring `const` or `let` variables inside a `switch` statement.
- **Complete React Hook Dependencies**: Ensure all `useEffect`, `useCallback`, and `useMemo` hooks have complete dependency arrays or explicitly documented refs.
- **No Em Dashes (`—`)**: Never use em dashes (`—`) anywhere across the repository (docs, blog, landing page, terms, privacy, UI text, or code comments). Use regular hyphens (`-`), colons, commas, or parentheses instead.

## Git & Pull Request Guidelines

- **Lowercase Only for Git & PRs**: Always write commit messages, PR reviews/review comments, and PR titles/descriptions/messages strictly in lowercase only.
- **No AI Co-Author Trailers**: Never add `Co-authored-by` lines for Claude or any AI (no `noreply@anthropic.com`). The only bot credit is `trydecember[bot]`, which `scripts/release.ts` sets as the author of release commits.

## Outreach & Cold Email Standards

- **Template & Targets**: Draft in `scripts/email.txt`, targets in `scripts/target.txt` (or `--csv`). Lowercase only for names and text (e.g. `hi pratyush,`).
- **Engine**: Run `python3 scripts/outreach.py` (`--dry-run` or `--send`, 35s pacing, auto-logged history).

## Announcement & Product Marketing Standards

- **Script (the only way)**: The admin panel does not send email. Draft in `scripts/announcement.html` / `.txt`, users in `scripts/users.txt` (only users who did not turn product emails off), then run `python3 scripts/announce.py` (`--test <email>` first, then `--send` only after the user says to send; 20s pacing, auto-logged history).
- **Resend free plan**: 100 emails a day and 3,000 a month, shared with sign-in codes. Keep at least 30 a day free for sign-in codes.
- **Personal notes**: Send from Gmail (chetan@trydecember.com), not through Resend.
