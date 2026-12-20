identification division.
program-id. file-negative.
environment division.
input-output section.
file-control.
    select test-file assign to "wasmup-absent-fixture-20261218.txt"
        organization is line sequential
        file status is fs.
data division.
file section.
fd test-file.
01 rec pic x(20).
working-storage section.
01 fs pic xx.
procedure division.
    open input test-file
    display fs
    if fs not = "35" move 1 to return-code end-if
    stop run.
