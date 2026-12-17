# <img src="./logo.png" width="32" height="32" alt=""> MCBE JSON UI Tester

[Open the tester](https://json-ui-tester.mcbe.dev/) · [한국어](./README.ko.md) · [CLI for agents and CI](./docs/agent-workflow.md) · [MCBE Dev Wiki](https://github.com/mcbe-dev/wiki)

Preview and debug Minecraft Bedrock Edition JSON UI resource packs without starting the game. Load your pack over vanilla, supply mock screen data, and inspect how bindings, expressions, and layout rules affect each control.

Use the **browser** to interact with a screen. Use the **CLI** to check a pack after an edit, compare diagnostics with a client Content Log, or make a build fail on pack errors or warnings.

![A custom server form in the tester with its pack list, screen preview, and diagnostics](./docs/server-form.jpg)

## Try a binding in the playground

The built-in sample includes a control that tries to convert the string `"35"` to a number. You can trace the warning back to the expression that produced it.

1. [Open the tester](https://json-ui-tester.mcbe.dev/) and wait for the initial pack load. Set **Root** to `demo.playground` and choose **Start over**.
2. In **Diagnostics**, search for `EXP-16`. The warning points to `playground/col/row_num`.
3. Open **Files**, select `ui/demo.json`, and find `row_num`. Its property bag sets `#v` to `"35"`. The expression `(#v * 1)` displays an empty value here. Use `(#v - 0)` to get a number.
4. Replace the value of that row’s `source_property_name` with `"('Result = ' + ((#v - 0) + 1))"` and press **Ctrl+Enter**. The row should show `Result = 36`. Search for `EXP-16` again to check that the warning is gone.

Edits in **Files** apply to the current browser tab. Copy changes you want to keep back into your resource pack.

## Preview your pack

In **Packs**, choose **Add my resource pack folder** and select the folder containing `ui/`. The tester reads the selected files in your browser. It merges packs from top to bottom, so place vanilla first and your highest-priority overrides last. Remove the sample pack if you want to isolate your changes.

Choose a **Root** in `namespace.control` form. Under **Host**, select the data source for that screen and choose **Apply host**. For example, use `server_form.third_party_server_screen` with a server form title, body, and buttons. You can also supply HUD messages, chest slots, or raw host JSON.

| What you want to check | Where to look |
| --- | --- |
| A control is missing or covered | Enable **Outlines** and **Hidden**. Use **Inspect** to check the control tree, bounds, layer, and inherited definitions. |
| A label has the wrong value | Inspect its property bag, bindings, and variables. Try the expression with a smaller property bag in **Expressions**. |
| A binding changes after an update | **Next tick** sends host data again while preserving control state. **Start over** rebuilds the tree. |
| A layout breaks on a phone | Switch **Platform** to pocket, choose a screen size, then use **Fit screen** to adjust preview zoom. |
| A translation changes the layout | Change **Game language** to load a different `texts/*.lang` file. **UI language** controls the tester’s own messages. |
| A teammate needs a reproducible finding | Search **Diagnostics** by message, control path, or rule ID. **Save JSON** downloads the filtered results. |

When a mixed stack produces a finding that vanilla alone also produces, the tester marks it as `vanilla`. Enable **Show vanilla's own** to see those findings. Use **Errors only** to narrow the current list.

## Run locally

Use **Node.js 20 or newer**. The server, CLI, and tests run without installing dependencies.

```sh
git clone https://github.com/mcbe-dev/json-ui-tester.git
cd json-ui-tester
node serve.mjs
```

Open [localhost:5178](http://localhost:5178). The server looks for `../bedrock-samples/resource_pack` and `../../bedrock-samples/resource_pack`. Set the `VANILLA` environment variable to use another resource pack directory. If no local vanilla pack is available, the browser fetches vanilla from GitHub. Use `--no-vanilla` to try that fallback explicitly.

With a local vanilla directory available, you can preload packs in merge order. These packs replace the built-in sample.

```sh
node serve.mjs 5180 --pack ../packs/theme --pack ../packs/server
```

### Reopen a screen with the same inputs

Save a scenario as `scenarios/playground.json` in the repository. Keep the sample pack enabled for this example.

```json
{
  "root": "demo.playground",
  "screen": { "w": 400, "h": 200 },
  "platform": "pocket",
  "language": "en_US",
  "zoom": 2
}
```

Run `node serve.mjs 5181 --static ./scenarios` and open [the saved scenario](http://localhost:5181/?scenario=/static/playground.json). Append `&view=stage` to hide the tester controls for screenshot comparisons. Scenarios can also supply `host`, `mode`, and `items`. Screen dimensions are in GUI units.

## Check a screen from the command line

These commands work with the sample alone. The first lists loaded definitions and their source files. The second builds the playground and explains the rules cited in its diagnostics.

```sh
node cli.mjs --sample --list-roots --json
node cli.mjs --sample --root demo.playground --json --explain
```

For a custom server form, pass the vanilla and pack directories explicitly. Quote the button list so the shell passes it as one argument.

```sh
node cli.mjs --vanilla ../bedrock-samples/resource_pack --pack ./my_rp --root server_form.third_party_server_screen --host server_form --title "Shop" --buttons "Apple;Bread"
```

Add `--content-log saved.log` to compare the run with a Bedrock Content Log captured for the same screen. Use `node cli.mjs --help` for all options.

### Automate a check

With `--json`, read stdout as one JSON document even if the command fails. A screen report includes the control count, visible labels and their positions, findings with rule IDs, and separate severity counts for the pack and vanilla.

| Exit code | Meaning for screen analysis |
| --- | --- |
| `0` | No pack finding reached the selected threshold. |
| `1` | The pack produced an error, or a warning with `--fail-on warn`. |
| `2` | The run failed. Check `error.code` and `error.message` for invalid arguments, missing files, or an unknown root. |

The playground deliberately triggers warnings. Its default check exits with `0`, while adding `--fail-on warn` returns `1`. See the [agent and CI guide](./docs/agent-workflow.md) for a Node.js report consumer and details of the versioned JSON format.

## How closely does it match Bedrock?

The tester models client behavior using in-game measurements, native client findings, vanilla examples, and the Cinnabar reconstruction. **Measured first** is the default. Select **CN reconstruction as is** or pass `--cn` to compare the alternative model.

Diagnostics cite rules from the [MCBE Dev Wiki](https://github.com/mcbe-dev/wiki). For example, `EXP` covers expressions, `BND` covers bindings, and `COL` covers collections and factories. `NB` references native findings. `CN` identifies separate reconstruction notes. The [collection index notes](./docs/collection-indices.md) show how evidence becomes a regression test.

| Context | Vanilla source |
| --- | --- |
| Hosted preview and browser fallback | [bedrock-samples 1.26.50.4](https://github.com/Mojang/bedrock-samples/tree/46ba6ea985fb5a92d79a9419198f10dda14c199d/resource_pack) |
| Local preview and CLI | The resource pack directory you provide |
| Desktop and pocket regression checks | [bedrock-samples 1.26.70.3](https://github.com/Mojang/bedrock-samples/tree/8f675ac1018d3c170a8cc1027421275c7867ad2b/resource_pack) |

Vanilla files are loaded separately. The repository includes screenshots of vanilla UI.

**Verify the final screen in Bedrock.** Mock hosts supply only some client bindings. Many native renderers appear as placeholders, browser glyphs can differ from the game, and TGA-only textures do not draw. The tester flags known crash and freeze risks without reproducing them.

## Development and verification

Run `npm test` to check the engine, CLI, localization, and recorded client cases. To investigate a discrepancy, start with the smallest pack and host input that reproduce it.

- [Golden cases](./test/golden/README.md) pair small packs with observations from the client.
- [Vanilla sweep](./tools/vanilla-sweep.mjs) checks screen findings against [desktop and pocket baselines](./test/baselines/).
- [Rule synchronization](./tools/sync-rules.mjs) compares the [bundled rule snapshot](./data/rules.json) with a local wiki checkout. Run `node tools/sync-rules.mjs ../wiki --check` for a read-only check.
- [GitHub Actions](./.github/workflows/pages.yml) runs the checks and deploys the browser app from `main`.

The [browser app](./src/app.js) and [CLI](./cli.mjs) share the [engine](./src/engine/) and [diagnostic report format](./src/report.js). The [sample pack](./samples/sample-pack.js) contains the playground and server form examples.
