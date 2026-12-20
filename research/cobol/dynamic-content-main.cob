identification division.
program-id. dynamic-content-main.
data division.
working-storage section.
01 target-name pic x(8) value "ADDVALUE".
01 amount pic 9(4) value 12.
procedure division.
    call target-name using by content amount
    display amount
    stop run.
