identification division.
program-id. dynamic-multi.
data division.
working-storage section.
01 target-name pic x(7) value "COUNTER".
procedure division.
    call target-name
    move "OTHER" to target-name
    call target-name
    move "MISSING" to target-name
    call target-name on exception display "MISSING OK"
    end-call
    move "COUNTER" to target-name
    call target-name
    stop run.
