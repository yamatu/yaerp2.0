package service

import (
	"bytes"
	"net"
	"testing"
	"time"

	"github.com/emersion/go-imap"
	"github.com/emersion/go-imap/backend/memory"
	imapclient "github.com/emersion/go-imap/client"
	"github.com/emersion/go-imap/server"

	"yaerp/internal/model"
)

func TestMailDisplayFetchTracksWasUnreadAndToggleCycle(t *testing.T) {
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	imapServer := server.New(memory.New())
	imapServer.AllowInsecureAuth = true
	go func() { _ = imapServer.Serve(listener) }()
	defer imapServer.Close()

	conn, err := imapclient.Dial(listener.Addr().String())
	if err != nil {
		t.Fatal(err)
	}
	defer conn.Logout()
	if err := conn.Login("username", "password"); err != nil {
		t.Fatal(err)
	}

	raw := "From: buyer@example.com\r\nTo: sales@example.com\r\nSubject: Inquiry\r\n\r\nHello"
	if err := conn.Append("INBOX", nil, time.Now(), bytes.NewBufferString(raw)); err != nil {
		t.Fatal(err)
	}
	mbox, err := conn.Select("INBOX", false)
	if err != nil {
		t.Fatal(err)
	}
	uid := mbox.UidNext - 1

	// 1. Opening an unread message must set wasUnread = true; after applying the
	//    same fallback as GetMessage, \Seen must be persisted on the server.
	fetched, err := fetchMailForDisplay(conn, uid)
	if err != nil {
		t.Fatal(err)
	}
	if !fetched.wasUnread {
		t.Fatalf("expected wasUnread=true for newly appended unseen mail")
	}
	seqset := new(imap.SeqSet)
	seqset.AddNum(uid)
	if !hasMailFlag(fetched.message.Flags, imap.SeenFlag) {
		if err := updateMailFlag(conn, seqset, imap.SeenFlag, true); err != nil {
			t.Fatal(err)
		}
	}

	// 2. Opening an already-read message must set wasUnread = false.
	fetchedAgain, err := fetchMailForDisplay(conn, uid)
	if err != nil {
		t.Fatal(err)
	}
	if fetchedAgain.wasUnread {
		t.Fatalf("expected wasUnread=false for already-read mail")
	}

	// 3. Marking the read message back to UNREAD must clear \Seen so the next
	//    open detects wasUnread = true and re-applies \Seen.
	if err := updateMailFlag(conn, seqset, imap.SeenFlag, false); err != nil {
		t.Fatal(err)
	}
	unseenCriteria := imap.NewSearchCriteria()
	unseenCriteria.WithoutFlags = []string{imap.SeenFlag}
	unseenAfterMarkUnread, err := conn.UidSearch(unseenCriteria)
	if err != nil {
		t.Fatal(err)
	}
	if len(unseenAfterMarkUnread) == 0 {
		t.Fatalf("expected unseen UIDs > 0 after marking read mail unread")
	}

	// Select read-write again (reusing connection with NOOP) and re-open.
	if err := selectMailFolder(conn, "INBOX", false); err != nil {
		t.Fatal(err)
	}
	fetchedReopened, err := fetchMailForDisplay(conn, uid)
	if err != nil {
		t.Fatal(err)
	}
	if !fetchedReopened.wasUnread {
		t.Fatalf("expected wasUnread=true when re-opening mail marked unread")
	}
	if !hasMailFlag(fetchedReopened.message.Flags, imap.SeenFlag) {
		if err := updateMailFlag(conn, seqset, imap.SeenFlag, true); err != nil {
			t.Fatal(err)
		}
	}

	// After re-opening, unseen count must drop back down by 1.
	unseenAfterReread, err := conn.UidSearch(unseenCriteria)
	if err != nil {
		t.Fatal(err)
	}
	if len(unseenAfterReread) != len(unseenAfterMarkUnread)-1 {
		t.Fatalf("expected unseen count=%d after re-reading, got %d", len(unseenAfterMarkUnread)-1, len(unseenAfterReread))
	}
}

func TestMailCacheGenerationGuardsPreventStaleWrites(t *testing.T) {
	svc := NewMailService(nil, nil, "test-secret")
	account := &model.MailAccount{
		ID:           42,
		UserID:       7,
		Provider:     "imap",
		EmailAddress: "sales@example.com",
	}

	// Populate detail cache under "inbox" (lowercase) and verify case-insensitive
	// normalization for INBOX hits and invalidates cleanly.
	svc.putCachedMessageDetail(account.ID, "inbox", 101, &model.MailMessageDetail{
		MailMessageSummary: model.MailMessageSummary{UID: 101, Folder: "INBOX", Read: true},
	})
	if cached, ok := svc.getCachedMessageDetail(account.ID, "INBOX", 101); !ok || !cached.Read {
		t.Fatalf("expected normalized INBOX detail cache hit, got ok=%v cached=%#v", ok, cached)
	}

	// Populate folder and summary caches.
	svc.imapFolderMu.Lock()
	startFolderGen := svc.imapFolderGen[account.ID]
	svc.imapFolderMu.Unlock()
	svc.cacheIMAPFoldersIfGen(account.ID, []model.MailFolder{{Name: "INBOX", Role: "inbox", Unread: 3}}, startFolderGen, true)

	svc.summaryMu.Lock()
	svc.summaryCache = map[int64]mailSummaryCacheEntry{
		account.UserID: {
			summary:   &model.MailSummary{Configured: true, Enabled: true, Unread: 3},
			expiresAt: time.Now().Add(time.Minute),
		},
	}
	svc.summaryMu.Unlock()

	// Invalidate mailbox state (simulating mark read / mark unread).
	svc.invalidateMailboxState(account, true, "", 101)

	if _, ok := svc.getCachedMessageDetail(account.ID, "INBOX", 101); ok {
		t.Fatalf("expected detail cache entry to be invalidated")
	}
	svc.summaryMu.Lock()
	_, summaryExists := svc.summaryCache[account.UserID]
	summaryGen := svc.summaryGen[account.UserID]
	svc.summaryMu.Unlock()
	if summaryExists || summaryGen == 0 {
		t.Fatalf("expected summaryCache cleared and generation bumped, exists=%v gen=%d", summaryExists, summaryGen)
	}

	// An in-flight folder fetch that captured startFolderGen BEFORE invalidation
	// must NOT poison the cache after invalidation.
	svc.cacheIMAPFoldersIfGen(account.ID, []model.MailFolder{{Name: "INBOX", Role: "inbox", Unread: 3}}, startFolderGen, true)
	svc.imapFolderMu.Lock()
	_, staleFolderCached := svc.imapFolders[account.ID]
	svc.imapFolderMu.Unlock()
	if staleFolderCached {
		t.Fatalf("stale in-flight folder list poisoned imapFolders cache after invalidation")
	}
}

func TestAliMailInvalidateMailboxStateClearsFoldersAndSummary(t *testing.T) {
	svc := NewMailService(nil, nil, "test-secret")
	account := &model.MailAccount{
		ID:           4,
		UserID:       1,
		Provider:     "alimail",
		EmailAddress: "sales@vibocnc.com",
	}

	svc.aliFolderMu.Lock()
	svc.aliFolders[account.ID] = aliMailFolderCache{
		Folders:   []model.MailFolder{{Name: "2", Role: "inbox", Unread: 1}},
		ExpiresAt: time.Now().Add(time.Minute),
	}
	svc.aliFolderMu.Unlock()

	svc.summaryMu.Lock()
	svc.summaryCache = map[int64]mailSummaryCacheEntry{
		account.UserID: {
			summary:   &model.MailSummary{Configured: true, Enabled: true, Unread: 1},
			expiresAt: time.Now().Add(time.Minute),
		},
	}
	svc.summaryMu.Unlock()

	svc.invalidateMailboxState(account, false, "2", 8675)

	svc.aliFolderMu.Lock()
	_, hasAliFolders := svc.aliFolders[account.ID]
	aliGen := svc.aliFolderGen[account.ID]
	svc.aliFolderMu.Unlock()
	if hasAliFolders || aliGen == 0 {
		t.Fatalf("expected aliFolders cleared and generation bumped, has=%v gen=%d", hasAliFolders, aliGen)
	}

	svc.summaryMu.Lock()
	_, hasSummary := svc.summaryCache[account.UserID]
	svc.summaryMu.Unlock()
	if hasSummary {
		t.Fatalf("expected summaryCache cleared for AliMail user")
	}
}
