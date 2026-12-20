identification division.
program-id. main-test.
data division.
working-storage section.
01 amount pic 9(4) value 12.
procedure division.
    call "ADDVALUE" using amount
    display amount
    stop run.
end program main-test.
identification division.
program-id. ADDVALUE.
data division.
linkage section.
01 amount pic 9(4).
procedure division using amount.
    add 30 to amount
    goback.
end program ADDVALUE.
