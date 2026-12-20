identification division.
program-id. dynamic-type-main.
data division.
working-storage section.
01 target-name pic x(8) value "ADDVALUE".
01 amount pic 9(4) value 12.
01 extra binary-long value 30.
01 result-code binary-long.
procedure division.
    call target-name using by reference amount by reference extra returning result-code on exception display "TYPE OK" end-call
    display amount


    move 0 to return-code
    stop run.
