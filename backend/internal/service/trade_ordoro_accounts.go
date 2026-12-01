package service

import (
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"crypto/sha256"
	"database/sql"
	"encoding/base64"
	"errors"
	"fmt"
	"strings"
	"time"

	"yaerp/internal/model"
)

var errOrdoroNotConfigured = errors.New("你的账号还没有开通 Ordoro，请管理员在「外贸设置 → Ordoro 账号」中为你填写 Ordoro API 密钥")

// SetOrdoroSecretKey derives the key that encrypts stored Ordoro secrets.
func (s *TradeService) SetOrdoroSecretKey(secret string) {
	s.ordoroSecretKey = sha256.Sum256([]byte(secret + ":ordoro-account"))
}

func (s *TradeService) sealOrdoroSecret(value string) (string, error) {
	block, err := aes.NewCipher(s.ordoroSecretKey[:])
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := rand.Read(nonce); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(gcm.Seal(nonce, nonce, []byte(value), nil)), nil
}

func (s *TradeService) openOrdoroSecret(value string) (string, error) {
	data, err := base64.RawURLEncoding.DecodeString(value)
	if err != nil {
		return "", fmt.Errorf("Ordoro 密钥配置损坏，请重新填写")
	}
	block, err := aes.NewCipher(s.ordoroSecretKey[:])
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(data) < gcm.NonceSize() {
		return "", fmt.Errorf("Ordoro 密钥配置损坏，请重新填写")
	}
	plain, err := gcm.Open(nil, data[:gcm.NonceSize()], data[gcm.NonceSize():], nil)
	if err != nil {
		return "", fmt.Errorf("Ordoro 密钥无法解密，请重新填写")
	}
	return string(plain), nil
}

// ordoroClientFor builds the client of the user's own Ordoro account.
func (s *TradeService) ordoroClientFor(userID int64) (*ordoroClient, *model.TradeOrdoroAccount, error) {
	account, err := s.repo.GetOrdoroAccount(userID)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil, errOrdoroNotConfigured
	}
	if err != nil {
		return nil, nil, err
	}
	if !account.Enabled {
		return nil, nil, errOrdoroNotConfigured
	}
	secret, err := s.openOrdoroSecret(account.SecretEncrypted)
	if err != nil {
		return nil, nil, err
	}
	return newOrdoroClient(s.ordoroBaseURL, account.APIKey, secret), account, nil
}

func (s *TradeService) OrdoroStatus(userID int64) (*model.TradeOrdoroStatus, error) {
	admin, err := s.isAdmin(userID)
	if err != nil {
		return nil, err
	}
	status := &model.TradeOrdoroStatus{CanManage: admin}
	account, err := s.repo.GetOrdoroAccount(userID)
	switch {
	case errors.Is(err, sql.ErrNoRows):
	case err != nil:
		return nil, err
	default:
		status.Configured = account.Enabled
		status.CompanyName = account.CompanyName
	}
	return status, nil
}

func maskOrdoroKey(key string) string {
	if len(key) <= 8 {
		return strings.Repeat("•", len(key))
	}
	return key[:4] + "••••" + key[len(key)-4:]
}

// ListOrdoroAccounts lists every employee's Ordoro account for admins.
func (s *TradeService) ListOrdoroAccounts(userID int64) ([]model.TradeOrdoroAccount, error) {
	if err := s.requireTradeAdmin(userID, "只有管理员可以管理 Ordoro 账号"); err != nil {
		return nil, err
	}
	accounts, err := s.repo.ListOrdoroAccounts()
	if err != nil {
		return nil, err
	}
	for index := range accounts {
		accounts[index].APIKeyMasked = maskOrdoroKey(accounts[index].APIKey)
	}
	return accounts, nil
}

// SaveOrdoroAccount stores an employee's key pair after checking it with
// Ordoro. Admins manage every account; an employee whose account an admin
// has opened may replace their own key pair.
func (s *TradeService) SaveOrdoroAccount(actorID, targetID int64, request *model.SaveTradeOrdoroAccountRequest) (*model.TradeOrdoroAccount, error) {
	if request == nil {
		return nil, fmt.Errorf("Ordoro 账号信息不能为空")
	}
	admin, err := s.isAdmin(actorID)
	if err != nil {
		return nil, err
	}
	existing, err := s.repo.GetOrdoroAccount(targetID)
	if err != nil && !errors.Is(err, sql.ErrNoRows) {
		return nil, err
	}
	if errors.Is(err, sql.ErrNoRows) {
		existing = nil
	}
	if !admin && (actorID != targetID || existing == nil || !existing.Enabled) {
		return nil, fmt.Errorf("只有管理员可以开通或修改员工的 Ordoro 账号")
	}
	if !admin {
		request.Enabled = true
	}
	if _, err := s.userRepo.GetByID(targetID); err != nil {
		return nil, fmt.Errorf("员工不存在")
	}

	key := strings.TrimSpace(request.APIKey)
	secret := strings.TrimSpace(request.APISecret)
	if key == "" && existing != nil {
		key = existing.APIKey
	}
	if key == "" {
		return nil, fmt.Errorf("请填写 Ordoro API Key（客户端 ID）")
	}
	account := &model.TradeOrdoroAccount{UserID: targetID, APIKey: key, Enabled: request.Enabled}
	switch {
	case secret != "":
		if account.SecretEncrypted, err = s.sealOrdoroSecret(secret); err != nil {
			return nil, err
		}
	case existing != nil && existing.APIKey == key:
		account.SecretEncrypted = existing.SecretEncrypted
		account.CompanyName = existing.CompanyName
		if secret, err = s.openOrdoroSecret(existing.SecretEncrypted); err != nil {
			return nil, err
		}
	default:
		return nil, fmt.Errorf("请填写 Ordoro 密钥（客户端密钥）")
	}
	if account.Enabled {
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		name, err := newOrdoroClient(s.ordoroBaseURL, key, secret).companyName(ctx)
		if err != nil {
			return nil, fmt.Errorf("密钥验证失败：%w", err)
		}
		account.CompanyName = name
	}
	if err := s.repo.SaveOrdoroAccount(account, actorID); err != nil {
		return nil, err
	}
	saved, err := s.repo.GetOrdoroAccount(targetID)
	if err != nil {
		return nil, err
	}
	saved.APIKeyMasked = maskOrdoroKey(saved.APIKey)
	return saved, nil
}

func (s *TradeService) DeleteOrdoroAccount(actorID, targetID int64) error {
	if err := s.requireTradeAdmin(actorID, "只有管理员可以移除员工的 Ordoro 账号"); err != nil {
		return err
	}
	return s.repo.DeleteOrdoroAccount(targetID)
}

// OrdoroLabel downloads the shipping label Ordoro holds for an order imported
// from it. Someone without an Ordoro account of their own, e.g. the
// warehouse, prints through the account of the order's salesperson.
func (s *TradeService) OrdoroLabel(userID, orderID int64, pdfType string) ([]byte, string, error) {
	order, err := s.GetOrder(userID, orderID)
	if err != nil {
		return nil, "", fmt.Errorf("业务单不存在或无权访问")
	}
	number, ok := strings.CutPrefix(order.ImportKey, ordoroImportPrefix)
	if !ok || number == "" {
		return nil, "", fmt.Errorf("这张业务单不是从 Ordoro 导入的")
	}
	if pdfType == "" {
		pdfType = "single_page"
	}
	if pdfType != "single_page" && pdfType != "multi_page" {
		return nil, "", fmt.Errorf("无效的面单格式")
	}
	client, _, err := s.ordoroClientFor(userID)
	if errors.Is(err, errOrdoroNotConfigured) && order.OwnerID != userID {
		client, _, err = s.ordoroClientFor(order.OwnerID)
		if errors.Is(err, errOrdoroNotConfigured) {
			err = fmt.Errorf("你和订单负责人都没有开通 Ordoro，无法读取面单")
		}
	}
	if err != nil {
		return nil, "", err
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()
	data, err := client.label(ctx, number, pdfType)
	if err != nil {
		return nil, "", err
	}
	return data, fmt.Sprintf("ordoro-label-%s.pdf", number), nil
}
