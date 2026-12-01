package main

import (
	"fmt"
	"os"
)

//go:wasmimport arithmetic add_i32
func addI32(left, right int32) int32

//go:wasmimport validation validate_total
func validateTotal(total int32) int32

func main() {
	left, right := int32(19), int32(23)
	if len(os.Args) == 2 && os.Args[1] == "reject" {
		right = -23
	} else if len(os.Args) != 1 {
		fmt.Fprintln(os.Stderr, "usage: command [reject]")
		os.Exit(64)
	}

	total := addI32(left, right)
	if validateTotal(total) != 1 {
		fmt.Printf("rejected: %d + %d = %d\n", left, right, total)
		os.Exit(2)
	}
	fmt.Printf("accepted: %d + %d = %d\n", left, right, total)
}
