#include <gmp.h>
#include <stdio.h>
int main(void) {
    mpz_t price, quantity, total;
    mpz_inits(price, quantity, total, NULL);
    mpz_set_ui(price, 123456);
    mpz_set_ui(quantity, 3);
    mpz_mul(total, price, quantity);
    mpz_add_ui(total, total, 1);
    gmp_printf("%Zd\n", total);
    mpz_clears(price, quantity, total, NULL);
    return 0;
}
