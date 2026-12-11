# Golden cases: the client's own Content Log

Each folder is one small UI measured in the real client. `test/golden.test.mjs` runs the same UI through the tester
and checks it against what the client printed and drew.

| File | What it holds |
| --- | --- |
| `pack/ui/...` | The UI files. Each case has its own namespace and a `root` definition |
| `case.json` | `what` the case checks, `root`, the `client` version and `measured` date, `known_missing` and `known_extra` |
| `content-log.txt` | The client's Content Log while the case was on screen, as saved (`[UI][error]-...` lines). Absent until measured |
| `tester_draws` in `case.json` | For a case that is read from the screen rather than the log: what the tester draws today, to hold against a screenshot |
| `labels.json` | Optional: control name to the text the client drew, for labels whose text comes from a binding |

`known_missing` lists client lines the tester does not give yet, and `known_extra` lists client messages the tester
gives that the client did not print, each with a reason. The test fails when either list is out of date, so a fix to
the tester shows up as a change here.

To measure: `node tools/golden-kit.mjs <out dir>` writes one resource pack that puts every case on the HUD. Turn on
the Content Log (Settings > Creator > Content Log GUI, errors and warnings), open a world with the pack, and save
the log lines of each case into its `content-log.txt`. Fill `client` and `measured` in `case.json`.
