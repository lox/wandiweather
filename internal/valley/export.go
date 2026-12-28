package valley

import (
	"os"
	"path/filepath"
)

// Export writes the same page and immutable assets as Handler to a new directory.
func Export(dir string) error {
	if err := os.Mkdir(dir, 0o755); err != nil {
		return err
	}
	s := build()
	for address, name := range s.files {
		data, err := embedded.ReadFile(name)
		if err != nil {
			return err
		}
		file := filepath.Join(dir, address)
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			return err
		}
		if err := os.WriteFile(file, data, 0o644); err != nil {
			return err
		}
	}
	return os.WriteFile(filepath.Join(dir, "index.html"), s.page, 0o644)
}
