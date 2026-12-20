identification division.
program-id. table-test.
data division.
working-storage section.
01 values-table.
   02 item-value pic 9(3) occurs 3 times.
01 idx binary-long.
01 total-value pic 9(4) value 0.
procedure division.
    move 10 to item-value(1)
    move 20 to item-value(2)
    move 30 to item-value(3)
    perform varying idx from 1 by 1 until idx > 3
        add item-value(idx) to total-value
    end-perform
    display total-value
    stop run.
