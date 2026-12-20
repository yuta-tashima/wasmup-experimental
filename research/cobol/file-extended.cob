identification division.
program-id. file-extended.
environment division.
input-output section.
file-control.
    select test-file assign to "extended-record.txt"
        organization is line sequential
        file status is fs.
data division.
file section.
fd test-file.
01 rec pic x(20).
working-storage section.
01 fs pic xx.
procedure division.
    open output test-file
    perform check-status
    move "FIRST" to rec
    write rec
    perform check-status
    move "SECOND" to rec
    write rec
    perform check-status
    close test-file
    perform check-status
    open extend test-file
    perform check-status
    move "THIRD" to rec
    write rec
    perform check-status
    close test-file
    perform check-status
    open input test-file
    perform check-status
    perform 3 times
        read test-file
        perform check-status
        display function trim(rec)
    end-perform
    read test-file
    if fs not = "10" move 1 to return-code stop run end-if
    close test-file
    perform check-status
    stop run.
check-status.
    if fs not = "00"
        display "STATUS:" fs
        move 1 to return-code
        stop run
    end-if.
