identification division.
program-id. ADDVALUE.
data division.
linkage section.
01 amount pic 9(4).
01 extra binary-long.
procedure division using by reference amount by value extra.
    add extra to amount
    move 7 to return-code
    goback.
