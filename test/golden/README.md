# Golden cases: the client's own Content Log

Each folder is one small UI measured in the real client. `test/golden.test.mjs` runs the same UI through the tester
and checks it against what the client printed and drew.

| File | What it holds |
| --- | --- |
| `pack/ui/...` | The UI files. Each case has its own namespace and a `root` definition |
| `case.json` | `what` the case checks, `root`, the `client` version and `measured` date, `known_missing` and `known_extra` |
| `content-log.txt` | The client's Content Log while the case was on screen, as saved (`[UI][error]-...` lines). Absent until measured |
| `tester_draws` in `case.json` | For a case read from the screen and not measured yet: what the tester draws today |
| `labels.json` | Optional: control name to the text the client drew, for labels whose text comes from a binding or a merge |
| `widths.json` | Optional: control name to the width in UI pixels that the client drew, read from its UI tree |
| `result` in `case.json` | For a case read from the screen: which rule the client followed |

`known_missing` lists client lines the tester does not give yet, and `known_extra` lists client messages the tester
gives that the client did not print, each with a reason. The test fails when either list is out of date, so a fix to
the tester shows up as a change here.

To measure: `node tools/golden-kit.mjs <out dir>` writes one resource pack that puts every case on the HUD. Turn on
the Content Log (Settings > Creator > Content Log GUI, errors and warnings), open a world with the pack, and save
the log lines of each case into its `content-log.txt`. Fill `client` and `measured` in `case.json`. Close the game
normally before reading the saved log: the client writes it in blocks of about 4 KB, and a forced close loses what
it had not written yet. An empty `content-log.txt` means the client logged nothing for that case.

A case runs once it has a `content-log.txt` or a `measured` date. A case measured only from the screen checks its
`labels.json` and `widths.json` and leaves the log alone until a run saves one.
