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

// SetOrdoroSecretKey derives the key that encrypts stored Ordoro secrets
// and the independent domain-separated key for encrypted product label QR codes.
func (s *TradeService) SetOrdoroSecretKey(secret string) {
	s.ordoroSecretKey = sha256.Sum256([]byte(secret + ":ordoro-account"))
	s.labelQRKey = sha256.Sum256([]byte(secret + ":label-qr-v1"))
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

func (s *TradeService) OrdoroStatus(userID int64, realActorID ...int64) (*model.TradeOrdoroStatus, error) {
	admin, err := s.isAdmin(userID)
	if err != nil {
		return nil, err
	}
	if !admin && len(realActorID) > 0 && realActorID[0] > 0 && realActorID[0] != userID {
		if realAdmin, rErr := s.isAdmin(realActorID[0]); rErr == nil && realAdmin {
			admin = true
		}
	}
	status := &model.TradeOrdoroStatus{CanManage: admin}
	account, err := s.repo.GetOrdoroAccount(userID)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		if len(realActorID) > 0 && realActorID[0] > 0 && realActorID[0] != userID {
			if fallbackAcc, fErr := s.repo.GetOrdoroAccount(realActorID[0]); fErr == nil && fallbackAcc != nil && fallbackAcc.Enabled {
				status.Configured = true
				status.CompanyName = fallbackAcc.CompanyName
			}
		}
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
			// Ordoro's Settings UI places a "Copy" button immediately beside each key;
			// users frequently paste "xxxxCopy". Retry once with trailing "Copy" stripped.
			var apiErr *ordoroError
			if errors.As(err, &apiErr) && (apiErr.status == 401 || apiErr.status == 403) {
				trimmedKey := strings.TrimSuffix(key, "Copy")
				trimmedSecret := strings.TrimSuffix(secret, "Copy")
				if trimmedKey != key || trimmedSecret != secret {
					if retryName, retryErr := newOrdoroClient(s.ordoroBaseURL, trimmedKey, trimmedSecret).companyName(ctx); retryErr == nil {
						key, secret, name, err = trimmedKey, trimmedSecret, retryName, nil
						account.APIKey = key
						if sealed, sealErr := s.sealOrdoroSecret(secret); sealErr == nil {
							account.SecretEncrypted = sealed
						}
					}
				}
			}
		}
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

func orderOrdoroNumber(order *model.TradeOrder) string {
	if order == nil {
		return ""
	}
	if n := strings.TrimSpace(order.OrdoroOrderNumber); n != "" {
		return n
	}
	if number, ok := strings.CutPrefix(order.ImportKey, ordoroImportPrefix); ok {
		return strings.TrimSpace(number)
	}
	return ""
}

func (s *TradeService) ordoroClientForOrder(userID int64, order *model.TradeOrder, realActorID ...int64) (*ordoroClient, int64, error) {
	tried := map[int64]bool{}
	candidates := make([]int64, 0, 5)
	addCandidate := func(id int64) {
		if id > 0 && !tried[id] {
			tried[id] = true
			candidates = append(candidates, id)
		}
	}
	if order != nil && order.OrdoroAccountUserID != nil {
		addCandidate(*order.OrdoroAccountUserID)
	}
	if order != nil {
		addCandidate(order.OwnerID)
	}
	addCandidate(userID)
	if len(realActorID) > 0 {
		addCandidate(realActorID[0])
	}

	for _, candidateID := range candidates {
		client, account, err := s.ordoroClientFor(candidateID)
		if err == nil && client != nil {
			return client, account.UserID, nil
		}
		if !errors.Is(err, errOrdoroNotConfigured) {
			return nil, 0, err
		}
	}

	// If the caller (or real operator) is admin/manager/warehouse and only one enabled Ordoro account exists, fall back to it.
	allowShared := false
	if access, err := s.loadTradeUserAccess(userID); err == nil && (access.profile.CanViewAllOrders || access.positionCodes["packing"] || access.positionCodes["logistics"] || access.positionCodes["warehouse"]) {
		allowShared = true
	}
	if !allowShared && len(realActorID) > 0 && realActorID[0] > 0 {
		if isRealAdmin, err := s.isAdmin(realActorID[0]); err == nil && isRealAdmin {
			allowShared = true
		}
	}
	if allowShared {
		if ids, listErr := s.repo.ListEnabledOrdoroAccountUserIDs(); listErr == nil && len(ids) == 1 {
			if client, account, cErr := s.ordoroClientFor(ids[0]); cErr == nil && client != nil {
				return client, account.UserID, nil
			}
		}
	}
	return nil, 0, fmt.Errorf("你和订单负责人都没有开通 Ordoro，无法读取面单或装箱单")
}

func selectOrdoroPackingList(profiles []ordoroPackingList, requestedID int64, orderDefaultID *int64) *ordoroPackingList {
	if len(profiles) == 0 {
		return nil
	}
	if requestedID > 0 {
		for i := range profiles {
			if profiles[i].ID == requestedID {
				return &profiles[i]
			}
		}
	}
	if orderDefaultID != nil && *orderDefaultID > 0 {
		for i := range profiles {
			if profiles[i].ID == *orderDefaultID {
				return &profiles[i]
			}
		}
	}
	for i := range profiles {
		if profiles[i].IsDefault {
			return &profiles[i]
		}
	}
	return &profiles[0]
}

func formatOrdoroRawAddress(addr ordoroAddress) string {
	lines := make([]string, 0, 5)
	if s := strings.TrimSpace(addr.Street1); s != "" {
		lines = append(lines, s)
	}
	if s := strings.TrimSpace(addr.Street2); s != "" {
		lines = append(lines, s)
	}
	cityStateZip := strings.TrimSpace(strings.Join(nonEmptyOrdoroParts(addr.City, addr.State), ", "))
	if zip := strings.TrimSpace(addr.Zip); zip != "" {
		if cityStateZip != "" {
			cityStateZip += " " + zip
		} else {
			cityStateZip = zip
		}
	}
	if cityStateZip != "" {
		lines = append(lines, cityStateZip)
	}
	if country := strings.TrimSpace(addr.Country); country != "" {
		lines = append(lines, country)
	}
	return strings.Join(lines, "\n")
}

// buildOrdoroLabelDoc merges local ERP order details with optional live Ordoro
// order data, packing list profile, and warehouse ship-from address.
func buildOrdoroLabelDoc(order *model.TradeOrder, number string, remote *ordoroOrder) *ordoroLabelDoc {
	doc := &ordoroLabelDoc{
		OrderNo:           order.OrderNo,
		OrdoroOrderNumber: number,
		CustomerName:      firstNonEmptyTrade(order.CustomerCompany, order.CustomerName),
		OwnerName:         order.OwnerName,
		Country:           order.DestinationCountry,
		ShippingAddress:   order.ShippingAddress,
		Notes:             order.Notes,
		Lines:             make([]ordoroLabelLine, 0, len(order.Items)),
	}
	if !order.CreatedAt.IsZero() {
		doc.OrderDate = order.CreatedAt.In(time.Local).Format("2006-01-02")
	}
	for _, item := range order.Items {
		doc.Lines = append(doc.Lines, ordoroLabelLine{
			SKU:           item.SKU,
			ProductName:   item.ProductName,
			Specification: item.Specification,
			Quantity:      item.Quantity - item.CancelledQuantity,
			Unit:          item.Unit,
		})
	}
	if len(order.Parcels) > 0 {
		doc.Carrier = order.Parcels[0].Carrier
		doc.TrackingNumber = order.Parcels[0].TrackingNo
		if order.Parcels[0].ShipDate != nil {
			doc.ShipDate = order.Parcels[0].ShipDate.Format("2006-01-02")
		}
	}
	if remote != nil {
		canViewPricing := order.Access == nil || order.Access.CanViewCustomerPricing
		canViewShipTo := order.Access == nil || order.Access.CanViewCustomer || order.Access.CanViewShipment
		canViewShipment := order.Access == nil || order.Access.CanViewShipment
		if canViewPricing {
			doc.Shipping, doc.Discount, doc.Tax = remote.ShippingAmount, remote.DiscountAmount, remote.TaxAmount
			doc.CustomerNotes = strings.TrimSpace(remote.NotesFromCustomer)
			if bill := formatOrdoroRawAddress(remote.BillingAddress); bill != "" {
				head := strings.Join(nonEmptyOrdoroParts(remote.BillingAddress.Company, remote.BillingAddress.Name), "\n")
				if head != "" {
					doc.BillingAddress = head + "\n" + bill
				} else {
					doc.BillingAddress = bill
				}
			}
		}
		doc.Barcode = strings.TrimSpace(remote.Barcode)
		if canViewShipTo {
			doc.ShipToName = strings.TrimSpace(remote.ShippingAddress.Name)
			doc.ShipToCompany = strings.TrimSpace(remote.ShippingAddress.Company)
			doc.ShipToPhone = strings.TrimSpace(remote.ShippingAddress.Phone)
			if c := ordoroCountryName(remote.ShippingAddress.Country); c != "" {
				doc.Country = c
			}
			if addr := formatOrdoroRawAddress(remote.ShippingAddress); addr != "" {
				doc.ShippingAddress = addr
			} else if addr := ordoroAddressText(remote.ShippingAddress); addr != "" {
				doc.ShippingAddress = addr
			}
		}
		if placed, ok := parseOrdoroTime(remote.OrderPlacedDate); ok {
			doc.OrderDate = placed.In(time.Local).Format("2006-01-02")
		}
		doc.ShippingMethod = firstNonEmptyTrade(
			strings.TrimSpace(remote.ShippingInfo.DisplayShippingMethod),
			strings.TrimSpace(remote.ShippingInfo.ShippingMethod),
			strings.TrimSpace(remote.RequestedShippingMethod),
		)
		if canViewShipment {
			if tracking := strings.TrimSpace(remote.ShippingInfo.TrackingNumber); tracking != "" {
				doc.TrackingNumber = tracking
				doc.Carrier = ordoroCarrierName(remote.ShippingInfo.CarrierName, tracking)
			}
		}
		if shipped, ok := parseOrdoroTime(remote.ShippingInfo.ShipDate); ok {
			doc.ShipDate = shipped.In(time.Local).Format("2006-01-02")
		}
		if len(remote.Lines) > 0 {
			remoteLines := make([]ordoroLabelLine, 0, len(remote.Lines))
			for _, line := range remote.Lines {
				if doc.CartOrderID == "" {
					doc.CartOrderID = strings.TrimSpace(line.CartOrderID)
				}
				name := firstNonEmptyTrade(strings.TrimSpace(line.OrderLineProductName), strings.TrimSpace(line.ProductName))
				linePrice, lineTotal := 0.0, 0.0
				if canViewPricing {
					linePrice, lineTotal = line.ItemPrice, line.TotalPrice
				}
				remoteLines = append(remoteLines, ordoroLabelLine{
					Price: linePrice, LineTotal: lineTotal,
					SKU:         strings.TrimSpace(line.SKU),
					ProductName: name,
					Details:     strings.TrimSpace(line.Details),
					UPC:         strings.TrimSpace(line.UPC),
					Quantity:    line.Quantity,
				})
			}
			doc.Lines = remoteLines
		}
	}
	return doc
}

func hydrateOrdoroPackingContext(ctx context.Context, client *ordoroClient, docs []*ordoroLabelDoc, remotes []*ordoroOrder, requestedProfileID int64) {
	if client == nil || len(docs) == 0 {
		return
	}
	profiles, _ := client.packingLists(ctx)
	warehouses, _ := client.warehouses(ctx)
	logoDataURL := client.companyLogo(ctx)
	for i, doc := range docs {
		var orderProfileID *int64
		var whID int64
		if i < len(remotes) && remotes[i] != nil {
			orderProfileID = remotes[i].ShippingInfo.PackingListID
			if remotes[i].Warehouse != nil {
				whID = remotes[i].Warehouse.ID
			}
		}
		if chosen := selectOrdoroPackingList(profiles, requestedProfileID, orderProfileID); chosen != nil {
			copyProfile := *chosen
			doc.Profile = &copyProfile
		}
		doc.LogoDataURL = logoDataURL
		if whID > 0 {
			if wh, ok := warehouses[whID]; ok {
				doc.ShipFromName = firstNonEmptyTrade(strings.TrimSpace(wh.WarehouseName), strings.TrimSpace(wh.Address.Name))
				doc.ShipFromAddress = formatOrdoroRawAddress(wh.Address)
			}
		}
		if doc.ShipFromAddress == "" {
			for _, wh := range warehouses {
				if wh.IsDefault {
					doc.ShipFromName = firstNonEmptyTrade(strings.TrimSpace(wh.WarehouseName), strings.TrimSpace(wh.Address.Name))
					doc.ShipFromAddress = formatOrdoroRawAddress(wh.Address)
					break
				}
			}
		}
	}
}

// OrdoroLabel downloads the shipping label Ordoro holds for an order, renders
// the account's configured Ordoro Packing List PDF (ordoro_packing_list /
// ordoro_packing_list_thermal), or automatically renders a print-ready 4x6 / A4
// shipping + product label PDF when Ordoro only carries manual tracking.
func (s *TradeService) OrdoroLabel(userID, orderID int64, pdfType, overrideOrderNumber string, packingListID int64, realActorID ...int64) ([]byte, string, string, error) {
	order, err := s.GetOrder(userID, orderID)
	if err != nil {
		return nil, "", "", fmt.Errorf("业务单不存在或无权访问")
	}
	if order.Access == nil || (!order.Access.CanViewShipment && !order.Access.CanViewPacking && !order.Access.CanViewCustomer) {
		return nil, "", "", fmt.Errorf("当前岗位无权打印该业务单的面单或装箱单")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, "", "", err
	}
	boundNumber := orderOrdoroNumber(order)
	number := strings.TrimSpace(overrideOrderNumber)
	if number != "" && number != boundNumber && !access.profile.CanViewAllOrders && order.OwnerID != userID {
		return nil, "", "", fmt.Errorf("无权指定其他 Ordoro 单号打印面单")
	}
	if number == "" {
		number = boundNumber
	}
	pdfType = strings.TrimSpace(pdfType)
	if pdfType == "" {
		pdfType = "single_page"
	}
	switch pdfType {
	case "single_page", "multi_page", "combined", "additional_docs", "ordoro_packing_list", "ordoro_packing_list_thermal":
	default:
		return nil, "", "", fmt.Errorf("无效的面单或装箱单格式")
	}
	if pdfType == "additional_docs" && !order.Access.CanViewCustomerPricing && !order.Access.CanViewCustomer {
		return nil, "", "", fmt.Errorf("当前岗位无权下载 Ordoro 附加单据")
	}

	var remote *ordoroOrder
	var client *ordoroClient
	var clientErr error
	// Prevent cross-account Ordoro IDOR: if a non-manager overrides order_number
	// to something other than the bound order number, only allow querying their
	// own Ordoro credentials, never another user's order.OrdoroAccountUserID.
	if number != "" && number != boundNumber && !access.profile.CanViewAllOrders {
		client, _, clientErr = s.ordoroClientFor(userID)
	} else {
		client, _, clientErr = s.ordoroClientForOrder(userID, order, realActorID...)
	}
	ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
	defer cancel()

	if clientErr == nil && client != nil && number != "" {
		if fetched, fetchErr := client.getOrder(ctx, number); fetchErr == nil && fetched != nil {
			remote = fetched
		}
		if pdfType == "additional_docs" {
			data, labelErr := client.label(ctx, number, "additional_docs")
			if labelErr != nil {
				return nil, "", "", labelErr
			}
			return data, fmt.Sprintf("ordoro-docs-%s.pdf", number), "ordoro", nil
		}
		// Only call Ordoro /v3/label when pdfType is single_page/multi_page, caller
		// is allowed to view shipping/customer PII, AND remote confirms has_label.
		canDownloadRawLabel := order.Access.CanViewShipment || order.Access.CanViewCustomer
		if canDownloadRawLabel && (pdfType == "single_page" || pdfType == "multi_page") && (remote == nil || remote.ShippingInfo.HasLabel) {
			data, labelErr := client.label(ctx, number, pdfType)
			if labelErr == nil {
				return data, fmt.Sprintf("ordoro-label-%s.pdf", number), "ordoro", nil
			}
			if !errors.Is(labelErr, errOrdoroNoLabelData) {
				return nil, "", "", labelErr
			}
		}
	} else if pdfType == "additional_docs" {
		return nil, "", "", fmt.Errorf("该订单尚未关联可用的 Ordoro 附加单据")
	}

	if pdfType == "ordoro_packing_list" && (remote == nil || len(remote.Lines) == 0) {
		return nil, "", "", fmt.Errorf("未读取到 Ordoro 商品明细，请核对关联单号和账号后刷新装箱单")
	}
	doc := buildOrdoroLabelDoc(order, number, remote)
	source := "smart_generated"
	filePrefix := "shipping-label"
	if pdfType == "ordoro_packing_list" || pdfType == "ordoro_packing_list_thermal" {
		if client != nil {
			hydrateOrdoroPackingContext(ctx, client, []*ordoroLabelDoc{doc}, []*ordoroOrder{remote}, packingListID)
		}
		source = "ordoro_packing_list"
		filePrefix = "ordoro-packing-list"
	}
	data, err := renderSmartOrdoroLabelsPDF([]*ordoroLabelDoc{doc}, pdfType)
	if err != nil {
		return nil, "", "", err
	}
	fileTag := firstNonEmptyTrade(number, order.OrderNo)
	return data, fmt.Sprintf("%s-%s.pdf", filePrefix, fileTag), source, nil
}

// OrdoroBatchLabels downloads one combined PDF of shipping labels or Ordoro
// configured packing lists for multiple orders.
func (s *TradeService) OrdoroBatchLabels(userID int64, request *model.BatchOrdoroLabelRequest, realActorID ...int64) ([]byte, string, string, error) {
	if request == nil || len(request.OrderIDs) == 0 {
		return nil, "", "", fmt.Errorf("请选择需要批量打印的订单")
	}
	pdfType := strings.TrimSpace(request.PDFType)
	if pdfType == "" {
		pdfType = "single_page"
	}
	switch pdfType {
	case "single_page", "multi_page", "combined", "ordoro_packing_list", "ordoro_packing_list_thermal":
	default:
		return nil, "", "", fmt.Errorf("无效的面单或装箱单格式")
	}
	seenIDs := map[int64]bool{}
	var chosenClient *ordoroClient
	var chosenAccountUserID int64
	isOrdoroPacking := pdfType == "ordoro_packing_list" || pdfType == "ordoro_packing_list_thermal"
	canUseOfficialBatch := pdfType != "combined" && !isOrdoroPacking
	orderNumbers := make([]string, 0, len(request.OrderIDs))
	docs := make([]*ordoroLabelDoc, 0, len(request.OrderIDs))
	remotes := make([]*ordoroOrder, 0, len(request.OrderIDs))

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	for _, id := range request.OrderIDs {
		if id <= 0 || seenIDs[id] {
			continue
		}
		seenIDs[id] = true
		order, err := s.GetOrder(userID, id)
		if err != nil {
			return nil, "", "", fmt.Errorf("业务单 #%d 不存在或无权访问", id)
		}
		if order.Access == nil || (!order.Access.CanViewShipment && !order.Access.CanViewPacking && !order.Access.CanViewCustomer) {
			return nil, "", "", fmt.Errorf("当前岗位无权打印业务单 #%d 的面单或装箱单", id)
		}
		number := orderOrdoroNumber(order)
		var remote *ordoroOrder
		if number == "" {
			canUseOfficialBatch = false
		}
		client, accountUserID, err := s.ordoroClientForOrder(userID, order, realActorID...)
		if err != nil {
			canUseOfficialBatch = false
		} else {
			if number != "" {
				if fetched, fetchErr := client.getOrder(ctx, number); fetchErr == nil && fetched != nil {
					remote = fetched
					if !fetched.ShippingInfo.HasLabel {
						canUseOfficialBatch = false
					}
				}
				orderNumbers = append(orderNumbers, number)
			}
			if chosenClient == nil {
				chosenClient = client
				chosenAccountUserID = accountUserID
			} else if chosenAccountUserID != accountUserID {
				if isOrdoroPacking {
					return nil, "", "", fmt.Errorf("所选订单来自不同 Ordoro 账号，请按账号分批打印以匹配各自模板")
				}
				canUseOfficialBatch = false
			}
		}
		if pdfType == "ordoro_packing_list" && (remote == nil || len(remote.Lines) == 0) {
			return nil, "", "", fmt.Errorf("订单 %s 未读取到 Ordoro 商品明细，请核对关联单号和账号后重试", order.OrderNo)
		}
		docs = append(docs, buildOrdoroLabelDoc(order, number, remote))
		remotes = append(remotes, remote)
	}
	if len(docs) == 0 {
		return nil, "", "", fmt.Errorf("没有可打印的订单")
	}
	if canUseOfficialBatch && chosenClient != nil && len(orderNumbers) == len(docs) {
		data, err := chosenClient.labelsBatch(ctx, orderNumbers, pdfType)
		if err == nil {
			return data, fmt.Sprintf("ordoro-labels-batch-%d.pdf", len(orderNumbers)), "ordoro", nil
		}
		if !errors.Is(err, errOrdoroNoLabelData) {
			return nil, "", "", err
		}
	}
	source := "smart_generated"
	filePrefix := "shipping-labels-batch"
	if isOrdoroPacking {
		if chosenClient != nil {
			hydrateOrdoroPackingContext(ctx, chosenClient, docs, remotes, request.PackingListID)
		}
		source = "ordoro_packing_list"
		filePrefix = "ordoro-packing-lists-batch"
	}
	data, err := renderSmartOrdoroLabelsPDF(docs, pdfType)
	if err != nil {
		return nil, "", "", err
	}
	return data, fmt.Sprintf("%s-%d.pdf", filePrefix, len(docs)), source, nil
}

// SearchOrdoroOrders queries the caller's (or real operator's / single shared) Ordoro account so
// users can search and bind live Ordoro orders in 1 click inside the label modal.
func (s *TradeService) SearchOrdoroOrders(userID int64, query string, realActorID ...int64) ([]model.TradeOrdoroSearchHit, error) {
	client, _, err := s.ordoroClientFor(userID)
	if err != nil && len(realActorID) > 0 && realActorID[0] > 0 && realActorID[0] != userID {
		client, _, err = s.ordoroClientFor(realActorID[0])
	}
	if err != nil {
		allowShared := false
		if access, accErr := s.loadTradeUserAccess(userID); accErr == nil && access.profile.CanViewAllOrders {
			allowShared = true
		}
		if !allowShared && len(realActorID) > 0 && realActorID[0] > 0 {
			if isRealAdmin, rErr := s.isAdmin(realActorID[0]); rErr == nil && isRealAdmin {
				allowShared = true
			}
		}
		if allowShared {
			if ids, listErr := s.repo.ListEnabledOrdoroAccountUserIDs(); listErr == nil && len(ids) == 1 {
				client, _, err = s.ordoroClientFor(ids[0])
			}
		}
	}
	if err != nil || client == nil {
		return nil, err
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	orders, err := client.searchOrders(ctx, query, 20)
	if err != nil {
		return nil, err
	}
	hits := make([]model.TradeOrdoroSearchHit, 0, len(orders))
	for _, o := range orders {
		hit := model.TradeOrdoroSearchHit{
			OrderNumber:    strings.TrimSpace(o.OrderNumber),
			Status:         o.Status,
			ShipToName:     strings.TrimSpace(o.ShippingAddress.Name),
			ShipToCompany:  strings.TrimSpace(o.ShippingAddress.Company),
			Country:        ordoroCountryName(o.ShippingAddress.Country),
			TrackingNumber: strings.TrimSpace(o.ShippingInfo.TrackingNumber),
			HasLabel:       o.ShippingInfo.HasLabel,
			Lines:          make([]model.TradeOrdoroLine, 0, len(o.Lines)),
		}
		if hit.TrackingNumber != "" {
			hit.Carrier = ordoroCarrierName(o.ShippingInfo.CarrierName, hit.TrackingNumber)
		}
		if placed, ok := parseOrdoroTime(o.OrderPlacedDate); ok {
			hit.PlacedDate = placed.In(time.Local).Format("2006-01-02")
		}
		for _, line := range o.Lines {
			if hit.CartOrderID == "" {
				hit.CartOrderID = strings.TrimSpace(line.CartOrderID)
			}
			hit.Lines = append(hit.Lines, model.TradeOrdoroLine{

				SKU:         strings.TrimSpace(line.SKU),
				ProductName: firstNonEmptyTrade(strings.TrimSpace(line.OrderLineProductName), strings.TrimSpace(line.ProductName)),
				Quantity:    line.Quantity,
			})
		}
		hits = append(hits, hit)
	}
	return hits, nil
}

// GetOrderOrdoroInfo returns local and (when reachable) live Ordoro product/shipping info
// plus the account's configured Ordoro Packing List profiles.
func (s *TradeService) GetOrderOrdoroInfo(userID, orderID int64, realActorID ...int64) (*model.TradeOrdoroOrderInfo, error) {
	order, err := s.GetOrder(userID, orderID)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	if order.Access == nil || (!order.Access.CanViewShipment && !order.Access.CanViewPacking && !order.Access.CanViewCustomer) {
		return nil, fmt.Errorf("当前岗位无权查看该业务单的 Ordoro 发货与装箱信息")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	canSeeAccountContact := access.profile.CanViewAllOrders || order.OwnerID == userID
	canSeeShipmentMeta := order.Access.CanViewShipment || order.Access.CanViewCustomer
	number := orderOrdoroNumber(order)
	info := &model.TradeOrdoroOrderInfo{
		OrderID:           order.ID,
		OrderNo:           order.OrderNo,
		OrdoroOrderNumber: number,
		Country:           order.DestinationCountry,
		ShippingAddress:   order.ShippingAddress,
		LabelSource:       "smart_generated",
		Lines:             make([]model.TradeOrdoroLine, 0, len(order.Items)),
	}
	if canSeeAccountContact {
		info.OrdoroAccountUserID = order.OrdoroAccountUserID
	}
	if !canSeeShipmentMeta {
		info.ShippingAddress = ""
	}
	for _, item := range order.Items {
		info.Lines = append(info.Lines, model.TradeOrdoroLine{
			SKU:         item.SKU,
			ProductName: item.ProductName,
			Quantity:    item.Quantity,
		})
	}
	if len(order.Parcels) > 0 {
		info.Carrier = order.Parcels[0].Carrier
		info.TrackingNumber = order.Parcels[0].TrackingNo
		if order.Parcels[0].ShipDate != nil {
			info.ShipDate = order.Parcels[0].ShipDate.Format("2006-01-02")
		}
	}
	client, accountUserID, clientErr := s.ordoroClientForOrder(userID, order, realActorID...)
	if clientErr != nil {
		info.HasOrdoroAccount = false
		if number != "" {
			info.Warning = clientErr.Error()
		}
		return info, nil
	}
	info.HasOrdoroAccount = true
	if info.OrdoroAccountUserID == nil && accountUserID > 0 && canSeeAccountContact {
		info.OrdoroAccountUserID = &accountUserID
	}
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	if profiles, pErr := client.packingLists(ctx); pErr == nil && len(profiles) > 0 {
		info.PackingLists = make([]model.TradeOrdoroPackingListProfile, 0, len(profiles))
		for _, p := range profiles {
			prof := model.TradeOrdoroPackingListProfile{
				ID:        p.ID,
				Name:      strings.TrimSpace(p.Name),
				IsDefault: p.IsDefault,
			}
			if canSeeAccountContact {
				prof.CustomText = strings.TrimSpace(p.CustomText)
				prof.Email = strings.TrimSpace(p.Email)
				prof.Phone = strings.TrimSpace(p.Phone)
				prof.Website = strings.TrimSpace(p.Website)
				prof.Footer = strings.TrimSpace(p.Footer)
				prof.ShipFromAliasName = strings.TrimSpace(p.ShipFromAliasName)
				prof.CustomerNotesLabel = strings.TrimSpace(p.CustomerNotesLabel)
				prof.LogoHash = strings.TrimSpace(p.LogoHash)
			}
			info.PackingLists = append(info.PackingLists, prof)
			if p.IsDefault && info.DefaultPackingListID == 0 {
				info.DefaultPackingListID = p.ID
			}
		}
		if info.DefaultPackingListID == 0 {
			info.DefaultPackingListID = info.PackingLists[0].ID
		}
	}
	if number == "" {
		return info, nil
	}
	remote, err := client.getOrder(ctx, number)
	if err != nil {
		info.Warning = "实时同步 Ordoro 明细失败，已展示本地商品数据：" + err.Error()
		return info, nil
	}
	info.Status = remote.Status
	info.Barcode = strings.TrimSpace(remote.Barcode)
	info.HasOrdoroLabel = remote.ShippingInfo.HasLabel
	info.HasAdditionalDocs = remote.ShippingInfo.HasAdditionalDocs && (order.Access.CanViewCustomerPricing || order.Access.CanViewCustomer)
	if remote.ShippingInfo.HasLabel {
		info.LabelSource = "ordoro"
	} else if len(info.PackingLists) > 0 {
		info.LabelSource = "ordoro_packing_list"
	} else {
		info.LabelSource = "smart_generated"
	}
	if canSeeShipmentMeta {
		info.ShippingMethod = firstNonEmptyTrade(
			strings.TrimSpace(remote.ShippingInfo.DisplayShippingMethod),
			strings.TrimSpace(remote.ShippingInfo.ShippingMethod),
			strings.TrimSpace(remote.RequestedShippingMethod),
		)
		info.TrackingURL = strings.TrimSpace(remote.ShippingInfo.TrackingURL)
		if len(remote.SiblingOrderNumbers) > 0 {
			info.SiblingOrderNumbers = append([]string(nil), remote.SiblingOrderNumbers...)
		}
	}
	if canSeeShipmentMeta {
		if c := ordoroCountryName(remote.ShippingAddress.Country); c != "" {
			info.Country = c
		}
		info.ShipToName = strings.TrimSpace(remote.ShippingAddress.Name)
		info.ShipToCompany = strings.TrimSpace(remote.ShippingAddress.Company)
		if addr := formatOrdoroRawAddress(remote.ShippingAddress); addr != "" {
			info.ShippingAddress = addr
		} else if addr := ordoroAddressText(remote.ShippingAddress); addr != "" {
			info.ShippingAddress = addr
		}
	} else if c := ordoroCountryName(remote.ShippingAddress.Country); c != "" {
		info.Country = c
	}
	if canSeeShipmentMeta {
		if tracking := strings.TrimSpace(remote.ShippingInfo.TrackingNumber); tracking != "" {
			info.TrackingNumber = tracking
			info.Carrier = ordoroCarrierName(remote.ShippingInfo.CarrierName, tracking)
			if shipped, ok := parseOrdoroTime(remote.ShippingInfo.ShipDate); ok {
				info.ShipDate = shipped.In(time.Local).Format("2006-01-02")
			}
		}
	}
	if len(remote.Lines) > 0 {
		remoteLines := make([]model.TradeOrdoroLine, 0, len(remote.Lines))
		for _, line := range remote.Lines {
			remoteLines = append(remoteLines, model.TradeOrdoroLine{

				SKU:         strings.TrimSpace(line.SKU),
				ProductName: firstNonEmptyTrade(strings.TrimSpace(line.OrderLineProductName), strings.TrimSpace(line.ProductName)),
				Quantity:    line.Quantity,
			})
		}
		info.Lines = remoteLines
	}
	return info, nil
}

// LinkOrderOrdoro attaches or clears an Ordoro order number on any existing trade order.
func (s *TradeService) LinkOrderOrdoro(userID, orderID int64, request *model.LinkTradeOrdoroRequest, realActorID ...int64) (*model.TradeOrder, error) {
	order, err := s.GetOrder(userID, orderID)
	if err != nil {
		return nil, fmt.Errorf("业务单不存在或无权访问")
	}
	access, err := s.loadTradeUserAccess(userID)
	if err != nil {
		return nil, err
	}
	if !access.profile.CanViewAllOrders && order.OwnerID != userID {
		return nil, fmt.Errorf("只有订单负责人或管理员可以关联 Ordoro 单号")
	}
	number := ""
	if request != nil {
		number = strings.TrimSpace(request.OrdoroOrderNumber)
	}
	if number == "" {
		if err := s.repo.LinkOrderOrdoro(orderID, "", nil); err != nil {
			return nil, err
		}
		s.notifyOrderUpdated(orderID)
		return s.GetOrder(userID, orderID)
	}
	var accountUID *int64
	var client *ordoroClient
	var uid int64
	var clientErr error
	// Never let a non-manager re-bind an order to an arbitrary Ordoro number
	// using a different user's stored OrdoroAccountUserID.
	if !access.profile.CanViewAllOrders && order.OrdoroAccountUserID != nil && *order.OrdoroAccountUserID != userID {
		var acc *model.TradeOrdoroAccount
		client, acc, clientErr = s.ordoroClientFor(userID)
		if clientErr == nil && acc != nil {
			uid = acc.UserID
		}
	} else {
		client, uid, clientErr = s.ordoroClientForOrder(userID, order, realActorID...)
	}
	if clientErr == nil && client != nil {
		if uid > 0 {
			accountUID = &uid
		}
		// Best effort: verify order exists & backfill tracking if order has no parcel yet.
		ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		if remote, rErr := client.getOrder(ctx, number); rErr == nil && remote != nil {
			if len(order.Parcels) == 0 && strings.TrimSpace(remote.ShippingInfo.TrackingNumber) != "" {
				row := buildOrdoroRow(*remote, nil)
				_ = s.saveOrdoroParcel(orderID, row)
			}
		}
	}
	if err := s.repo.LinkOrderOrdoro(orderID, number, accountUID); err != nil {
		return nil, err
	}
	s.notifyOrderUpdated(orderID)
	return s.GetOrder(userID, orderID)
}
