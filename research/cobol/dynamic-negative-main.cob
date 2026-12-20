identification division.
program-id. dynamic-negative-main.
data division.
working-storage section.
01 target-name pic x(8) value "ADDVALUE".
01 amount pic 9(4) value 12.
01 extra binary-long value -5.
01 result-code binary-long.
procedure division.
    call target-name using by reference amount by value extra returning result-code
    display amount
    if result-code not = 7 move 1 to return-code stop run end-if
    display "RETURN OK"
    move 0 to return-code
    stop run.
