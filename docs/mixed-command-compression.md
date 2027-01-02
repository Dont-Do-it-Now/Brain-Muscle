# Mixed-command output classification

A combined shell-style command may concatenate unrelated outputs with
no stage boundary. Before specialized test/package/git filters could
remove legitimate text from a later file read. Sequential stages
(separated by semicolon, newline, && or ||, ignoring directory changes)
now use a specialized processor only when all classify identically.
Otherwise fall back to generic compression, preserving the existing
recovery/byte budget. Single pipeline precedence and directory-specific
guards remain unchanged. Ambiguous separators in textual arguments may
also trigger generic compression; this is intentionally conservative.

Synthetic regression exercises test + file content and Git diff +
manifest content, homogeneous stages, directory changes, and existing
test pipeline precedence. Old focused suite failed the new mixed-stage
case; candidate focused10/10. This is output preservation, not a token
or performance gain. No shell commands, real provider or user sessions
were executed for the new fixture.

The MCP execute router launches a direct executable with an argument array,
not a shell chain. It explicitly keeps prior single-command classification,
including script source containing semicolons; the full recovery-reference
regression requires this behavior. This flag is internal to the direct
execution path; it never authorizes or changes command execution.

Actual full isolated Node18.20.8 + SQLite suite 187 passed, 3 platform skips, 0 failures. A prior naive sequence-only candidate failed the direct argv recovery regression and was rejected before this fix.
