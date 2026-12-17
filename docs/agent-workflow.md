# Reviewing a pack with an agent or CI

Use Node.js 20 or newer from the repository root. Try the built-in pack without downloading vanilla.

```sh
node cli.mjs --sample --list-roots --json
node cli.mjs --sample --root demo.playground --json --explain
node cli.mjs --sample --root demo.playground --json --fail-on warn
```

The sample deliberately triggers EXP-16. The second command succeeds and the third returns 1. Discovery returns sorted `roots` with `id`, `pack`, `path` and `vanilla`. These are all loaded definitions, including templates. Choose a screen that matches the host. Discovery returns catalog diagnostics and exits 0 when loading completes. Only screen analysis applies the failure threshold.

For a real pack, use the same inputs for discovery and analysis. Repeat `--pack` from lowest to highest priority.

```sh
node cli.mjs --vanilla ../bedrock-samples/resource_pack --pack ./my_rp --list-roots --json
node cli.mjs --vanilla ../bedrock-samples/resource_pack --pack ./my_rp --root server_form.third_party_server_screen --host server_form --buttons "Apple;Bread" --platform pocket --w 400 --h 200 --json --explain
```

## Read the report

With `--json`, parse stdout as one JSON document even on failure. Check `schemaVersion` (currently 1) and the process status before reading findings.

| Exit | Meaning | Action |
| --- | --- | --- |
| 0 | Analysis below the threshold | Inspect visible `labels` and their `rect` values in GUI units |
| 1 | A pack error, or a pack warning with `--fail-on warn` | Group `findings` by `where` and `ruleIds`, edit the pack and rerun |
| 2 | Invalid arguments, unavailable inputs or failed run | Read `error.code` and `error.message`. For `ROOT_NOT_FOUND`, check catalog findings and repeat discovery |

Analysis includes `root`, `controls`, `labels`, `failOn`, `exitCode`, `findings` and `summary`. Each finding has `level`, `msg`, `origin`, `ruleIds` and an optional `where`. Rule IDs come from citations in the message and may be empty. With `--explain`, look up available guide text in `explanations[id]`. Use `--ui-lang ko` for Korean messages. The game text uses `--language ko_KR` separately.

`summary.pack` and `summary.vanilla` each count `error`, `warn` and `info`. A mixed stack runs a vanilla comparison by default. Without a comparison (including `--no-vanilla-split`), findings count toward the pack threshold. Add `--content-log saved.log` to inspect `contentLog` differences against the same screen in the client.

## Example consumer

Run this as an ES module from the repository root.

```js
import { spawnSync } from 'node:child_process';

const run = spawnSync(process.execPath,
  ['cli.mjs', '--sample', '--root', 'demo.playground', '--json', '--explain'],
  { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
if (run.error) throw run.error;
const report = JSON.parse(run.stdout);
if (report.schemaVersion !== 1) throw Error('Unexpected report version');
if (report.error) console.error(report.error);
else for (const row of report.findings.filter(d => d.origin === 'pack')) {
  console.log(row.where, row.ruleIds, row.msg);
}
process.exitCode = run.status ?? 2;
```

## Compare in the browser

Set the same root, host, game language, platform and screen size. Use **Fit screen** to adjust zoom. In **Diagnostics**, search for `EXP-16` on the playground or enter a path. **Errors only** narrows the list further. The tab badge keeps the pack count while the result count follows the search. **Save JSON** exports the visible, deduplicated results and counts, including vanilla and informational rows only when shown. The export shares diagnostic fields with the CLI. It omits the CLI exit status and screen labels. Browser state can change after interactions. Confirm conclusions in the Bedrock client.
