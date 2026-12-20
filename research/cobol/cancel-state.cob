identification division.
program-id. cancel-test.
procedure division.
    call "COUNTER"
    call "COUNTER"
    cancel "COUNTER"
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
