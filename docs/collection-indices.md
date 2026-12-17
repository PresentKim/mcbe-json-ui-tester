# Collection index regressions

Run `node --test test/input.test.mjs` to reproduce the following cases.

| Setup | Previous result | Expected |
| --- | --- | --- |
| Nested lists named tabs, outer item 2, inner decoration with ignoreCollectionItem and index 7 | Radio selection used 7, no warning | Use the outer item 2 and warn about the unread property |
| Last declared child has string index "4" | Next factory index 41 | 0 |
| Last declared child opts out with index 4 | Next factory index 5 | 0 |
| Last declared child has integer index 4 | Next factory index 5 | 5 |

The [collection guide](https://github.com/mcbe-dev/wiki/blob/f54368be975802368ebfb2650a41e329cd0d3711/docs/json-ui/collections-and-factory.mdx) records the Windows 1.26.70.3 measurements for COL-44 (jui70-ka-5) and COL-26 (jui70-kn-3).
[NB-07](https://github.com/mcbe-dev/wiki/blob/f54368be975802368ebfb2650a41e329cd0d3711/docs/internals/json-ui-engine-findings.mdx) and [NB-764, NB-766 and NB-767](https://github.com/mcbe-dev/wiki/blob/f54368be975802368ebfb2650a41e329cd0d3711/native-binary/json-ui-1.26.70.3/18-collections-factory.md) describe component creation, integer parsing, ancestor lookup and factory continuation.
These combined cases are model regressions inferred from those rules. They have not been independently measured in the client.
