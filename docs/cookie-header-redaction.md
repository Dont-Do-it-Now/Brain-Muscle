# Explicit HTTP cookie headers in recovery text

Known textual Cookie and Set-Cookie header fields were not covered by
the existing secret redactor. Redact the complete value for explicit
quoted JSON fields, JSON arrays of repeated header strings, raw HTTP
header lines and quoted curl header arguments. Preserve surrounding text,
quoting, JSON array length and unrelated fields such as X-Cookie.
This is not a general HTTP parser or a guarantee to recognize all secret
formats. Existing saved text is not retroactively rewritten.

Verification (Node 24.24, synthetic strings only):

- New focused tests: baseline 1/4; candidate 4/4.
- Existing pure redaction tests: candidate 6/6.
- The recovery/SQLite integration fixture also covers cookie redaction;
  full integration remains to be run by CI (local dependency unavailable).
- A 100,000-value synthetic JSON cookie array redacts without exceptions.

A local same-process 100-pair alternating run, after 8 warmups per version,
used a 195,000-character ordinary log
(`"INFO task completed with normal result\\n".repeat(5000)`) and the same
log with a single raw Cookie line appended. Exact expected output checked
after every call. Times include the redaction and equality assertion, in ms:

| Workload | Baseline P50/P95/P99 | Candidate P50/P95/P99 |
|---|---:|---:|
| Ordinary | 1.631/2.309/3.000 | 1.753/2.706/4.232 |
| Explicit cookie | 1.701/4.006/6.190 | 2.964/7.729/11.060 |

This security fix adds scanning overhead; it does not claim a performance
improvement. Ordinary output is exactly equal; the cookie case intentionally
changes the output to remove synthetic credentials.
