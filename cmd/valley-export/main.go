// Command valley-export builds the static viewer without starting WandiWeather.
package main

import (
	"log"
	"os"

	"github.com/lox/wandiweather/internal/valley"
)

func main() {
	if len(os.Args) != 2 {
		log.Fatal("usage: valley-export NEW_DIRECTORY")
	}
	if err := valley.Export(os.Args[1]); err != nil {
		log.Fatal(err)
	}
}
