identification division.
program-id. ADDVALUE.
data division.
linkage section.
01 amount pic 9(4).
procedure division using amount.
    add 30 to amount
    goback.
