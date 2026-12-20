identification division.
program-id. cancel-test.
data division.
working-storage section.
01 target-name pic x(7) value "COUNTER".
procedure division.
    call "COUNTER"
    call "COUNTER"
    cancel target-name
    call "COUNTER"
    stop run.
end program cancel-test.
identification division.
program-id. COUNTER.
data division.
working-storage section.
01 counter-value pic 9(4) value 0.
procedure division.
    add 1 to counter-value
    display counter-value
    goback.
end program COUNTER.
