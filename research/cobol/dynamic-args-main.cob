identification division.
program-id. dynamic-args-main.
data division.
working-storage section.
01 target-name pic x(8) value "ADDVALUE".
01 amount pic 9(4) value 12.
01 extra pic 9(4) value 30.
01 result-code binary-long.
procedure division.
    call target-name using amount extra returning result-code
    display amount
    if result-code not = 7 move 1 to return-code stop run end-if
    display "RETURN OK"
    move 0 to return-code
    stop run.
