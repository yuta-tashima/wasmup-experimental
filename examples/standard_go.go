// A standard Go WASI command using only upstream Go library packages.
package main

import (
	"bufio"
	"encoding/json"
	"fmt"
	"os"
	"strings"
)

func main() {
	if len(os.Args) != 2 || os.Args[1] != "guest" {
		fmt.Fprintln(os.Stderr, "expected guest argument")
		os.Exit(7)
	}
	input, _ := bufio.NewReader(os.Stdin).ReadString('\n')
	manifest, err := os.ReadFile("/input/go.mod")
	if err != nil {
		fmt.Fprintln(os.Stderr, "explicit input directory required")
		os.Exit(8)
	}
	ch := make(chan int)
	go func() {
		ch <- 1 + 2 + 3 + 4 + 5
	}()
	result := struct {
		Total int    `json:"total"`
		Input string `json:"input"`
		Local bool   `json:"local"`
	}{<-ch, strings.TrimSpace(input), strings.Contains(string(manifest), "module example.com/hello-project-go")}
	if err := json.NewEncoder(os.Stdout).Encode(result); err != nil {
		os.Exit(9)
	}
}
