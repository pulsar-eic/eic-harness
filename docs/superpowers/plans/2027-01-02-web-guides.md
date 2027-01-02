# Web platform guides: design and plan

**Goal:** before building or correcting a screen, the agent can ask what the browser already does, from
Google's modern-web-guidance 1.0.5 (Apache-2.0), at a pinned version and without sending anything out.

**Why:** `ui-correggi.md` says "use what the browser already does" and gives no way to find it out.

## Design (approved by the user on 2027-01-02)

- The npm package is downloaded by the installer with the SHA-256 check already used for the photo engine, kept
  in the shared store and linked at `harness/.tools/web`. The project receives no package and no new skill.
- `harness/run web search "<query>"` and `harness/run web retrieve <id> [<id>]` are the only two commands.
  Telemetry off. No install, update, legacy-scan or opt-in to experimental features.
- **English only**, by request of the user: query, results, guides, messages and the agent's reference. A query
  whose words are mostly unknown to the engine's own vocabulary is refused with the request to translate it.
- `interfaccia/references/piattaforma.md` says when to ask and who wins: approved path and design system first.
- Advisory: not installed, Node below 22, or no guide found never blocks a ticket or a PASS.

Rejected: Google's own skill (`@latest`, "MANDATORY: Execute FIRST", against the single interface skill); an MCP
server (one more process for two local reads); `legacy-scan` as a gate (212 of 222 findings on a real project were
generic JavaScript style, zero on a deliberately bad dialog).

## Review focus

1. An Italian query must never return unrelated guides as if they were an answer.
2. A guide longer than the tool output limit must be readable whole, inside the project.
3. An experimental guide must not lead the agent to `npx …@latest` or to an opt-in.
4. Node 20, a missing package or a linked worktree: a clear line, no stack trace.
5. Telemetry stays off even when the environment or `.mwgrc` turns it on.

## Tasks

- [x] 1. `lib/tools.mjs`: `npmPackages(kind, packages, get)` from `lookEngine`; `lock.web`; link. Test in `test/files.test.mjs`.
- [x] 2. `payload/harness/web.mjs` with `web.test.mjs` (synthetic engine) and the entry in `harness/run`.
- [x] 3. `doctor.mjs` row, real search and retrieve in `runtime.test.mjs`, `test/e2e.sh`.
- [x] 4. `piattaforma.md` and its callers, both runtimes; HARNESS.md, README.md, THIRD_PARTY.md.
- [x] 5. Every guide of the real package retrieved, full e2e installation, independent review.
