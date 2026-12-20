       >>SOURCE FORMAT FREE
identification division.
program-id. decimal-test.
data division.
working-storage section.
01 price pic 9(7)v99 value 1234.56.
01 quantity pic 9(3) value 3.
01 total pic 9(10)v99.
01 result-text pic Z(9)9.99.
procedure division.
    compute total = price * quantity + 0.01
    move total to result-text
    display function trim(result-text)
    move 0 to return-code
    goback.
