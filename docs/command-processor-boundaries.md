# Shell output processor selection

The tool-output classifier is not a shell interpreter. A token appearing
inside a quoted or unquoted argument cannot select an unrelated lossy
processor. For example, `echo "npm test"` is generic, and
`rg -n "npm test" src` selects search, not the test processor.
Existing pipeline precedence and homogeneous sequential stages remain;
ambiguous or unfinished quoting is generic. The established direct-argv
route is unchanged. No command execution behavior is modified.

Node18 synthetic focused test: original 10/11, candidate 11/11; actual
SQLite-enabled test suite 190 pass, 2 skip, zero failures. Cases include
literal output retention, quoted separators, search/test/git pipeline
priority and simple environment prefixes.

Benchmark: Node18, after ten warmup pairs, 50 alternating batches of
10,000 classifier calls. Valid classifications and direct-argv result
checksums exact; misclassified cases intentionally fixed.

| Workload | Original P50/P95/P99 ms | Candidate |
|---|---:|---:|
| valid shell | 9.672/10.124/12.031 | 15.616/17.390/19.385 |
| corrected shell | 3.017/3.487/5.999 | 15.953/21.728/32.477 |
| direct argv | 5.554/7.903/10.113 | 5.557/7.518/14.321 |

The additional classification cost for valid shell commands is about
0.6 microseconds per call at the measured median. This is a correctness
change, not a general speed claim. No real agent commands, providers,
sessions, or network were used.
