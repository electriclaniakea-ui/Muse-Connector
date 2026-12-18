# Cherry Studio command policy — local CLI

Upstream [Cherry Studio v2.2.3](https://github.com/CherryHQ/cherry-studio/tree/ec32d838e62de52a360508bec71905316b0ebd7f/src/main/ai/toolApproval/commandPolicy), commit ec32d838e62de52a360508bec71905316b0ebd7f, policy 2026-11-13.1. Copyright Cherry Studio contributors. The accompanying LICENSE is the upstream GNU Affero General Public License v3. This directory contains the corresponding TypeScript and JavaScript sources for this local command-line adaptation.

2026-12-18 changes in Muse Connector

- Keep the bundled JSON, semantics, detector, schema and policy evaluator. Adapt TypeScript imports for Node's native TS support, explicit extensions, JSON imports and CommonJS interop.
- Replace application paths, logger, localization and built-in role constants via adapter.mjs. Use the installed VS Code Tree-sitter WASM assets. The call selects PowerShell and passes no Cherry-specific built-in agent role. The role-specific destructive detector is therefore not enabled for Muse.
- index.mjs exports a reduced result. cli.mjs reads one UTF-8 command from stdin and returns JSON. It has no network listener and does not run the supplied command. No prompt text or rule evidence is logged.
- Requires Node 22.18+ with TypeScript stripping enabled (tested on 26). Run npm ci --ignore-scripts in this directory to reinstall dependencies. Run node test.mjs for standalone evaluations.
- Muse Connector uses the CLI decision directly in Smart mode. Allow runs the original command, ask requests consent for the current invocation, and deny blocks it. A CLI startup failure or timeout requests consent. The Connector validates the initial working directory separately. Commands run with the Windows user’s permissions and may access resources outside the project.
