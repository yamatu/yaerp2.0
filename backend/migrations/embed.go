package migrations

import (
	"crypto/sha256"
	"database/sql"
	"embed"
	"encoding/hex"
	"fmt"
	"log"
	"sort"
	"strings"
	"unicode/utf8"

	"github.com/lib/pq"
)

//go:embed *.sql
var files embed.FS

// Apply executes embedded SQL migrations in filename order, recording each
// applied file's SHA-256 checksum in schema_migrations so unchanged scripts
// do not replay destructive backfills or take ACCESS EXCLUSIVE table locks on
// every server restart.
func Apply(db *sql.DB) error {
	if _, err := db.Exec(`
		CREATE TABLE IF NOT EXISTS schema_migrations (
			filename TEXT PRIMARY KEY,
			checksum TEXT NOT NULL,
			applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
		)`); err != nil {
		return fmt.Errorf("ensure schema_migrations table: %w", err)
	}

	applied := make(map[string]string)
	if rows, err := db.Query(`SELECT filename, checksum FROM schema_migrations`); err == nil {
		for rows.Next() {
			var fname, csum string
			if scanErr := rows.Scan(&fname, &csum); scanErr == nil {
				applied[fname] = csum
			}
		}
		_ = rows.Close()
	}

	entries, err := files.ReadDir(".")
	if err != nil {
		return fmt.Errorf("read embedded migrations: %w", err)
	}

	names := make([]string, 0, len(entries))
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".sql") {
			continue
		}
		names = append(names, entry.Name())
	}
	sort.Strings(names)

	pendingNames := make([]string, 0, len(names))
	pendingScripts := make([]string, 0, len(names))
	pendingChecksums := make([]string, 0, len(names))
	for _, name := range names {
		raw, err := files.ReadFile(name)
		if err != nil {
			return fmt.Errorf("read migration %s: %w", name, err)
		}
		sum := sha256.Sum256(raw)
		checksum := hex.EncodeToString(sum[:])
		if applied[name] == checksum {
			continue
		}
		pendingNames = append(pendingNames, name)
		pendingScripts = append(pendingScripts, string(raw))
		pendingChecksums = append(pendingChecksums, checksum)
	}

	if len(pendingScripts) == 0 {
		return nil
	}

	if err := terminateStaleMigrations(db, pendingScripts); err != nil {
		log.Printf("migrations: could not check for stale migration sessions: %v", err)
	}

	for index, script := range pendingScripts {
		name := pendingNames[index]
		if _, err := db.Exec(script); err != nil {
			return fmt.Errorf("apply migration %s: %w", name, err)
		}
		if _, err := db.Exec(
			`INSERT INTO schema_migrations (filename, checksum, applied_at)
			 VALUES ($1, $2, NOW())
			 ON CONFLICT (filename) DO UPDATE SET checksum = EXCLUDED.checksum, applied_at = NOW()`,
			name, pendingChecksums[index],
		); err != nil {
			return fmt.Errorf("record migration %s: %w", name, err)
		}
	}

	return nil
}

// staleMaintenancePatterns match long data rewrites a previous backend may have
// left running: the operation log compaction (including the version that ran
// as migration 057).
var staleMaintenancePatterns = []string{
	`%jsonb_set(l.metadata, '{field_changes}'%`,
}

// terminateStaleMigrations ends statements that a previous, killed backend
// left running in Postgres. Postgres only notices a vanished client when it
// next writes to it, so a long migration keeps its locks after the backend
// dies, and every later startup waits on them (ALTER TABLE / CREATE INDEX)
// before it can serve a single request.
func terminateStaleMigrations(db *sql.DB, scripts []string) error {
	patterns := append([]string{}, staleMaintenancePatterns...)
	for _, script := range scripts {
		if prefix := scriptPrefix(script, 80); prefix != "" {
			patterns = append(patterns, escapeLike(prefix)+"%")
		}
	}
	var terminated int
	err := db.QueryRow(
		`SELECT COUNT(*) FROM (
		     SELECT pg_terminate_backend(pid)
		     FROM pg_stat_activity
		     WHERE datname = current_database()
		       AND pid <> pg_backend_pid()
		       AND state <> 'idle'
		       AND query LIKE ANY($1)
		 ) AS ended`,
		pq.Array(patterns),
	).Scan(&terminated)
	if err != nil {
		return err
	}
	if terminated > 0 {
		log.Printf("migrations: ended %d statement(s) left running by a previous backend", terminated)
	}
	return nil
}

func scriptPrefix(script string, maxBytes int) string {
	var builder strings.Builder
	for _, r := range script {
		if builder.Len()+utf8.RuneLen(r) > maxBytes {
			break
		}
		builder.WriteRune(r)
	}
	return builder.String()
}

func escapeLike(value string) string {
	return strings.NewReplacer(`\`, `\\`, `%`, `\%`, `_`, `\_`).Replace(value)
}
