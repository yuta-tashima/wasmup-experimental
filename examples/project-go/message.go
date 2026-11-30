package main

import "example.com/hello-project-go/internal/message"

func greeting() string {
	return "Hello from a WASMUP " + message.Language + " project"
}
