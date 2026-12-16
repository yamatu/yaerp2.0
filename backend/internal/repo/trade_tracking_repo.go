package repo

import (
	"database/sql"
	"encoding/json"
	"errors"
	"time"

	"yaerp/internal/model"
)

func (r *TradeRepo) GetTrackingSettings() (*model.TradeTrackingSettingsRecord, error) {
	rec := &model.TradeTrackingSettingsRecord{UseProxyForIntl: true}
	err := r.db.QueryRow(
		`SELECT dhl_api_key_encrypted, track17_api_key_encrypted,
		        kuaidi100_customer, kuaidi100_key_encrypted,
		        kdniao_ebusiness_id, kdniao_api_key_encrypted,
		        use_proxy_for_intl, updated_at
		   FROM trade_tracking_settings
		  WHERE id = 1`,
	).Scan(
		&rec.DHLAPIKeyEncrypted, &rec.Track17APIKeyEncrypted,
		&rec.Kuaidi100Customer, &rec.Kuaidi100KeyEncrypted,
		&rec.KdniaoEBusinessID, &rec.KdniaoAPIKeyEncrypted,
		&rec.UseProxyForIntl, &rec.UpdatedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return rec, nil
	}
	return rec, err
}

func (r *TradeRepo) SaveTrackingSettings(rec *model.TradeTrackingSettingsRecord, updatedBy int64) (*model.TradeTrackingSettingsRecord, error) {
	err := r.db.QueryRow(
		`INSERT INTO trade_tracking_settings (
			id, dhl_api_key_encrypted, track17_api_key_encrypted,
			kuaidi100_customer, kuaidi100_key_encrypted,
			kdniao_ebusiness_id, kdniao_api_key_encrypted,
			use_proxy_for_intl, updated_by, updated_at
		) VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, NOW())
		ON CONFLICT (id) DO UPDATE SET
			dhl_api_key_encrypted = EXCLUDED.dhl_api_key_encrypted,
			track17_api_key_encrypted = EXCLUDED.track17_api_key_encrypted,
			kuaidi100_customer = EXCLUDED.kuaidi100_customer,
			kuaidi100_key_encrypted = EXCLUDED.kuaidi100_key_encrypted,
			kdniao_ebusiness_id = EXCLUDED.kdniao_ebusiness_id,
			kdniao_api_key_encrypted = EXCLUDED.kdniao_api_key_encrypted,
			use_proxy_for_intl = EXCLUDED.use_proxy_for_intl,
			updated_by = EXCLUDED.updated_by,
			updated_at = NOW()
		RETURNING updated_at`,
		rec.DHLAPIKeyEncrypted, rec.Track17APIKeyEncrypted,
		rec.Kuaidi100Customer, rec.Kuaidi100KeyEncrypted,
		rec.KdniaoEBusinessID, rec.KdniaoAPIKeyEncrypted,
		rec.UseProxyForIntl, updatedBy,
	).Scan(&rec.UpdatedAt)
	return rec, err
}

type TradeTrackingCacheRow struct {
	CarrierCode       string
	TrackingNo        string
	PhoneTail         string
	Provider          string
	StatusCode        string
	StatusLabel       string
	Origin            string
	Destination       string
	EstimatedDelivery string
	LastEventTime     string
	LastEventText     string
	Events            []model.TradeTrackingEvent
	RawError          string
	FetchedAt         time.Time
}

func (r *TradeRepo) GetTrackingCache(carrierCode, trackingNo string) (*TradeTrackingCacheRow, error) {
	row := &TradeTrackingCacheRow{}
	var rawEvents []byte
	err := r.db.QueryRow(
		`SELECT carrier_code, tracking_no, phone_tail, provider,
		        status_code, status_label, origin, destination,
		        estimated_delivery, last_event_time, last_event_text,
		        events_json, raw_error, fetched_at
		   FROM trade_tracking_cache
		  WHERE carrier_code = $1 AND tracking_no = $2`,
		carrierCode, trackingNo,
	).Scan(
		&row.CarrierCode, &row.TrackingNo, &row.PhoneTail, &row.Provider,
		&row.StatusCode, &row.StatusLabel, &row.Origin, &row.Destination,
		&row.EstimatedDelivery, &row.LastEventTime, &row.LastEventText,
		&rawEvents, &row.RawError, &row.FetchedAt,
	)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal(rawEvents, &row.Events)
	if row.Events == nil {
		row.Events = []model.TradeTrackingEvent{}
	}
	return row, nil
}

func (r *TradeRepo) UpsertTrackingCache(row *TradeTrackingCacheRow) error {
	if row == nil || row.TrackingNo == "" {
		return nil
	}
	events := row.Events
	if events == nil {
		events = []model.TradeTrackingEvent{}
	}
	rawEvents, err := json.Marshal(events)
	if err != nil {
		rawEvents = []byte("[]")
	}
	_, err = r.db.Exec(
		`INSERT INTO trade_tracking_cache (
			carrier_code, tracking_no, phone_tail, provider,
			status_code, status_label, origin, destination,
			estimated_delivery, last_event_time, last_event_text,
			events_json, raw_error, fetched_at
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, NOW())
		ON CONFLICT (carrier_code, tracking_no) DO UPDATE SET
			phone_tail = EXCLUDED.phone_tail,
			provider = EXCLUDED.provider,
			status_code = EXCLUDED.status_code,
			status_label = EXCLUDED.status_label,
			origin = EXCLUDED.origin,
			destination = EXCLUDED.destination,
			estimated_delivery = EXCLUDED.estimated_delivery,
			last_event_time = EXCLUDED.last_event_time,
			last_event_text = EXCLUDED.last_event_text,
			events_json = EXCLUDED.events_json,
			raw_error = EXCLUDED.raw_error,
			fetched_at = NOW()`,
		row.CarrierCode, row.TrackingNo, row.PhoneTail, row.Provider,
		row.StatusCode, row.StatusLabel, row.Origin, row.Destination,
		row.EstimatedDelivery, row.LastEventTime, row.LastEventText,
		rawEvents, row.RawError,
	)
	return err
}
