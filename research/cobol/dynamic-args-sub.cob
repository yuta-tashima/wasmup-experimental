identification division.
program-id. ADDVALUE.
data division.
linkage section.
01 amount pic 9(4).
01 extra pic 9(4).
procedure division using amount extra.
    add extra to amount
    move 7 to return-code
    goback.
