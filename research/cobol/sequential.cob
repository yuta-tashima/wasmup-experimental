identification division.
program-id. sequential-test.
environment division.
input-output section.
file-control.
    select test-file assign to "record.txt"
        organization is line sequential.
data division.
file section.
fd test-file.
01 test-record pic x(20).
procedure division.
    open output test-file
    move "COBOL FILE OK" to test-record
    write test-record
    close test-file
    open input test-file
    read test-file
    display function trim(test-record)
    close test-file
    stop run.
