identification division.
program-id. args-test.
data division.
working-storage section.
01 arg-value pic x(20).
01 input-value pic x(20).
procedure division.
    accept arg-value from argument-value
    accept input-value
    display function trim(arg-value) ":" function trim(input-value)
    stop run.
