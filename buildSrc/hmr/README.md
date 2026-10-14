# Browser HMR showcase

An opt-in Vite server for the complete browser Mail application, including its Calendar and Contacts routes. This is a local exploration, not an upstream-ready implementation. Application components and the existing production/desktop build commands are unchanged.

The [interactive walkthrough](walkthrough/index.html) explains the implementation through diagrams, runnable state/closure experiments, code comparisons and compatibility exercises. Open the HTML file directly in a browser, or follow the [serving instructions](walkthrough/README.md).

## Run

From this workspace:

```bash
source /home/tjennerjahn/tuta_workspace/scripts/build-env.sh
cd /home/tjennerjahn/tuta_workspace/tutanota
npm run dev:hmr -- --port 5184
```

Open http://127.0.0.1:5184. The default backend is production; `--test-backend` selects the repository's test environment. The default port is 5173. The server binds only to loopback. Use an appropriate test account. Closing the real mail composer saves a draft, even without pressing Send.

Assets, bundled workers, dependency optimization and type-checking caches live under `cache/hmr/<port>/`. Existing WebAssembly outputs are reused when available; otherwise the existing build tools prepare them. A separate TypeScript watch process reports errors without holding up updates and emits no application build files. `--no-types` disables that process.

## What updates in place

The transform applies to modules that import Mithril at runtime or register generated styles. It instruments function bodies while retaining their original identities and lexical environments. Existing instances, bound methods, constructor-created rendering closures, stored page renderers, event callbacks and style creators call the latest body. Module initialization and constructors are not replayed.

This matters in this repository: `MailView`, `CalendarView`, `ContactView`, `Dialog`, `HtmlEditor` and event-editor page callbacks use several different component patterns. Merely swapping exported classes or remounting Mithril would lose their state or leave stale closures behind. No component annotations or rewrites were needed for the verified scenarios.

After a compatible patch, registered styles regenerate and Mithril redraws its existing tree. Ordinary Mithril DOM reconciliation still applies: changing a key, element type or component structure can intentionally replace a subtree. Squire's DOM stays under Squire's control, preserving its editor instance and undo history for parent/style edits.

Examples suitable for a demonstration:

- Change a selector/class or rendering expression inside `MailEditor.view` with a draft open.
- Change `CalendarEventEditView.view` while an unsaved event's recurrence or guest page is open.
- Change `ContactEditor.view` or a shared `Dialog` rendering expression while editing a contact.
- Change an existing style value in the callback registered by `MainStyles.init`.

The console reports `[Tuta HMR]` updates and reload reasons. `window.__tutaHmr.updates` contains the last 1,000 timings; these start after the filesystem watcher reports a stable file and end after two animation frames. They are diagnostic timings, not a guarantee about display presentation. No account state is serialized by the HMR runtime.

## Boundaries and limitations

Changes to initialization, imports, function signatures/count/order, captured bindings or lifecycle setup trigger a reload. Source modules outside a hot boundary also reload. Worker dependencies are rebuilt before reloading. A module can explicitly opt out with a standalone `// @tuta-hmr-reload` comment. A brief 60 ms write-stability window makes rapid saves converge to the final contents.

The fallback puts the current route into Tuta's existing `/login?r=...` convention. It uses the application's existing saved-login behavior and unload guards. It does not save credentials or reconstruct unsaved forms. Without stored credentials, a reload requires signing in again.

Syntax errors leave the running tree intact and show Vite's error overlay. A rendering failure during refresh attempts to restore the previous implementation before Mithril discards its state; a corrected save clears the overlay. This is not a transaction: side effects already performed by a bad function cannot be undone, and asynchronous failures after refresh are ordinary application errors.

This is a deliberately bounded source transform, not a general JavaScript hot-swap compiler:

- One-shot helper computations are not rerun. If changing a helper should recompute already initialized data, reload or mark its module with `@tuta-hmr-reload`. Direct IIFEs and lifecycle bodies are guarded, but there is no whole-program initialization analysis.
- Functions involving `super`, native private fields, `new.target` or direct `eval` remain uninstrumented; edits to them require reload. Function reflection (`name`, `length`, `toString`) and function-expression constructors are not supported compatibility guarantees.
- Source maps cover generated function bodies; patch maps currently expose the transpiled JavaScript body rather than composing all the way back to TypeScript. Wrapper frames remain visible in debugging.
- All registered styles refresh on each update. The transform and dispatch add development-only CPU/memory overhead. Large-session profiling, memory-growth checks, all editor states and every component pattern have not been exhaustively tested.
- Electron and the standalone Calendar/Drive entry points are outside this showcase. Calendar and Contacts inside the browser Mail build are included.

## Verification

```bash
# No server needed:
npm run test:hmr

# Start a dev server in a separate terminal, then:
npx playwright install chromium firefox
TUTA_HMR_URL=http://127.0.0.1:5184 npm run test:hmr:browser
```

Browser tests temporarily edit real source files and restore them in `finally`. Run them sequentially, avoid editing those files concurrently, and use a checkout without an active demonstration. All running dev servers watching that checkout will observe the edits. The deliberate syntax-error/reload tests instead use an isolated temporary source tree.

Verified locally on 14 October 2026:

- Seven transform tests: retained methods/closures and independent mutable scopes, bound methods, default parameters, accessors, async/generators, recursive functions, compatibility rejection and source-map positions.
- Eight browser/integration tests: Chromium and Firefox each preserve login-form DOM identity/value/caret/focus over five saves; real ContactEditor state through component/shared-Dialog updates; and real HtmlEditor/Squire identity, text, selection, focus and undo/redo through component/generated-style updates. The integration tests also exercise the authenticated module import graph, syntax/render-error recovery, rapid saves and route fallback.
- The ten warm LoginForm save-to-DOM observations were **177–183 ms**, including the filesystem write, watcher delay and browser locator observation. These are local observations with the type checker running, not representative performance benchmarks. Browser-test suite duration was about 26 seconds.
- The user signed into the production-backed local client successfully after the const-enum compatibility fix. Manual checks in the in-app Chromium browser preserved a mail draft and undo/redo, an unsaved event's title/location/description/weekly recurrence and open recurrence/guest page, and an unsaved contact's text/focus/scroll position. The mail draft saved on close was moved to Trash with the user's permission; the event/contact were canceled without saving. Authenticated Firefox workflows have not been tested.
- TypeScript watch reported zero errors. These changes do not require a production rebuild; the production/desktop builds were not rerun for this feature.

Workspace evidence: `../build-logs/hmr-acceptance.log`, `../build-logs/hmr-test-server-final.log` (paths relative to the repository root). The module-graph regression imports `CalendarNotificationSender` first: the unbundled graph initially failed with `Cannot access 'EventInviteEmailType' before initialization`. Matching TypeScript's cross-module const-enum inlining fixes that cycle without modifying application code.

Follow-up on the same date: opening Settings exposed a second enum-inlining bug. `Captcha.ts`, a transitive dependency of the Settings route, contains `AdAttributionType.IOS.toString()`. Replacing the member with a bare numeric literal generated invalid `1.toString()` and caused the route import to fail. Inlined values are now parenthesized, also preserving negative-number exponentiation semantics. `type-exports.test.js` reproduces those cases through the actual TypeScript-symbol/Oxc pipeline; the module-graph test now loads Settings in both Chromium and Firefox. All eight transform/compatibility tests and nine browser/integration tests pass. The user also confirmed that Settings opens and stays open after signing in with the fix. Failure and verification logs are `../build-logs/hmr-enum-before.log`, `../build-logs/hmr-settings-before.log`, and `../build-logs/hmr-settings-browsers.log`.

## Implementation map

- `serve.js`: existing asset preparation, worker bundling, aliases, browser bootstrap and asynchronous type checking.
- `type-exports.js`: incremental TypeScript symbol graph for legacy type re-exports and const-enum inlining needed by native ESM.
- `transform.js`: function factories, retained lexical environments, conservative compatibility signatures and maps.
- `plugin.js`: Vite transformations, patch transport, worker/source invalidation and errors.
- `runtime.js` / `client.js`: stable dispatch, patch validation/recovery, style refresh, Mithril redraw and route fallback.
