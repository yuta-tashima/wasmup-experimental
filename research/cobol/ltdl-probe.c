#include <ltdl.h>
#include <stdio.h>
int main(void) {
    if (lt_dlinit() != 0) return 1;
    if (lt_dlexit() != 0) return 2;
    puts("LTDL OK");
    return 0;
}
