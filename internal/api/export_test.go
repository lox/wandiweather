package api

import "time"

// SetNowFunc overrides the server clock for deterministic testing.
func (s *Server) SetNowFunc(fn func() time.Time) {
	s.now = fn
}
