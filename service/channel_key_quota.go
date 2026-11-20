package service

import (
	"context"
	"fmt"
	"sync"
	"sync/atomic"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/i18n"
	"github.com/QuantumNous/new-api/logger"
	"github.com/QuantumNous/new-api/model"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/bytedance/gopkg/util/gopool"
)

const (
	channelKeyQuotaResumeInterval = time.Minute
	// An upstream may credit a renewed account hours after the key's reset.
	// A key that ran out within upstreamCreditWindow of its period start is
	// retried every upstreamCreditRetryInterval.
	upstreamCreditWindow        = 24 * time.Hour
	upstreamCreditRetryInterval = time.Hour
)

var (
	channelKeyQuotaResumeOnce    sync.Once
	channelKeyQuotaResumeRunning atomic.Bool
)

// ChannelKeyRow is one key of a channel with its quota state in the current
// period, as the key management API returns it.
type ChannelKeyRow struct {
	Index          int                    `json:"index"`
	Fingerprint    string                 `json:"fingerprint"`
	Preview        string                 `json:"preview"`
	Name           string                 `json:"name"`
	Status         int                    `json:"status"`
	DisabledReason string                 `json:"disabled_reason"`
	QuotaMode      string                 `json:"quota_mode"`
	EffectiveQuota *kitdto.KeyQuotaConfig `json:"effective_quota"`
	// CustomQuota is the key's own amount, kept while the channel cap is off.
	CustomQuota int64 `json:"custom_quota"`
	// ResetDay is the key's own reset day, 0 when it follows the channel.
	ResetDay     int      `json:"reset_day"`
	UsedQuota    int64    `json:"used_quota"`
	RequestCount int64    `json:"request_count"`
	PeriodStart  int64    `json:"period_start"`
	NextResetAt  int64    `json:"next_reset_at"`
	PausedAt     int64    `json:"paused_at"`
	Percent      *float64 `json:"percent"`
}

func keyQuotaPercent(cfg kitdto.KeyQuotaConfig, used int64) float64 {
	if cfg.MonthlyQuota <= 0 {
		return 0
	}
	return min(max(float64(used)*100/float64(cfg.MonthlyQuota), 0), 100)
}

func findKeyUsage(rows []model.ChannelKeyUsage, fingerprint string, periodStart int64) model.ChannelKeyUsage {
	for _, row := range rows {
		if row.KeyHash == fingerprint && row.PeriodStart == periodStart {
			return row
		}
	}
	return model.ChannelKeyUsage{KeyHash: fingerprint, PeriodStart: periodStart}
}

// BuildChannelKeyRows lists the keys of channel, which must hold its key,
// with their quota state at now, reading usage from rows.
func BuildChannelKeyRows(channel *model.Channel, rows []model.ChannelKeyUsage, now time.Time) []ChannelKeyRow {
	keys := channel.QuotaKeys()
	result := make([]ChannelKeyRow, 0, len(keys))
	for i, key := range keys {
		fingerprint := model.KeyFingerprint(key)
		mode, cfg := channel.EffectiveKeyQuota(fingerprint)
		meta := channel.ChannelInfo.KeyMeta[fingerprint]
		row := ChannelKeyRow{
			Index:          i,
			Fingerprint:    fingerprint,
			Preview:        model.KeyPreview(key),
			Name:           meta.Name,
			Status:         channel.KeyQuotaStatus(i),
			QuotaMode:      mode,
			EffectiveQuota: cfg,
			ResetDay:       meta.ResetDay,
		}
		if meta.QuotaMode == model.KeyQuotaModeCustom {
			row.CustomQuota = meta.MonthlyQuota
		}
		if row.Status != common.ChannelStatusEnabled {
			row.DisabledReason, _ = channel.KeyStatusReason(i)
		}
		if cfg != nil {
			start := model.QuotaPeriodStart(*cfg, now)
			usage := findKeyUsage(rows, fingerprint, start.Unix())
			row.UsedQuota, row.RequestCount, row.PausedAt = usage.UsedQuota, usage.RequestCount, usage.PausedAt
			row.PeriodStart, row.NextResetAt = start.Unix(), model.QuotaNextReset(*cfg, start).Unix()
			if cfg.MonthlyQuota > 0 {
				percent := keyQuotaPercent(*cfg, usage.UsedQuota)
				row.Percent = &percent
			}
		}
		result = append(result, row)
	}
	return result
}

// BuildKeyQuotaSummary aggregates the key rows of a channel for the channel
// list. Usage and limit add up the usable keys only, so disabled keys neither
// use nor add capacity; the percent compares the limit with the usage of the
// keys that have an amount.
func BuildKeyQuotaSummary(keyRows []ChannelKeyRow) *model.KeyQuotaSummary {
	summary := &model.KeyQuotaSummary{}
	var cappedUsed int64
	for _, row := range keyRows {
		switch row.Status {
		case common.ChannelStatusEnabled:
			summary.AvailableKeys++
		case common.ChannelStatusQuotaPaused:
			summary.PausedKeys++
		default:
			continue
		}
		if row.EffectiveQuota == nil {
			continue
		}
		summary.Enabled = true
		summary.TotalKeys++
		summary.UsedQuota += row.UsedQuota
		if row.EffectiveQuota.MonthlyQuota > 0 {
			cappedUsed += row.UsedQuota
			summary.LimitQuota += row.EffectiveQuota.MonthlyQuota
		}
		summary.WarnPercent, summary.StopPercent = row.EffectiveQuota.WarnPercent, row.EffectiveQuota.StopPercent
		if summary.NextResetAt == 0 || row.NextResetAt < summary.NextResetAt {
			summary.NextResetAt = row.NextResetAt
		}
	}
	if summary.LimitQuota > 0 {
		summary.Percent = keyQuotaPercent(kitdto.KeyQuotaConfig{MonthlyQuota: summary.LimitQuota}, cappedUsed)
	}
	return summary
}

func keyQuotaNotifyType(channelID int, fingerprint string, event string) string {
	return fmt.Sprintf("%s_%d_key_%s_%s", kitdto.NotifyTypeChannelUpdate, channelID, fingerprint, event)
}

func keyQuotaLabel(channel *model.Channel, key string) string {
	if name := channel.ChannelInfo.KeyMeta[model.KeyFingerprint(key)].Name; name != "" {
		return name
	}
	return model.KeyPreview(key)
}

func notifyKeyQuota(channel *model.Channel, key string, event string, subject string, content string, params map[string]any) {
	params["Name"], params["Id"], params["Key"] = channel.Name, channel.Id, keyQuotaLabel(channel, key)
	NotifyChannelWatchers(keyQuotaNotifyType(channel.Id, model.KeyFingerprint(key), event), func(lang string) (string, string) {
		return i18n.Translate(lang, subject, params), i18n.Translate(lang, content, params)
	})
}

// Pause reasons are stored on the key and translated by the web console.
const (
	keyQuotaReasonStopLine          = "Usage reached the stop line"
	keyQuotaReasonRecordFailed      = "Usage could not be recorded"
	keyQuotaReasonUpstreamExhausted = "Upstream quota exhausted"
)

func formatKeyQuota(quota int64) string {
	return logger.FormatQuota(int(min(quota, int64(common.MaxQuota))))
}

// RecordChannelKeyUsage adds a settled quota (negative for a refund) and
// requests to the ledger of the channel key that served them, and pauses the
// key at its stop line. A key without an enabled quota is not counted. When
// the ledger cannot be written the key is paused, failing closed.
func RecordChannelKeyUsage(channelID int, key string, quota int, requests int) {
	if channelID <= 0 || key == "" || quota == 0 && requests == 0 {
		return
	}
	channel, err := model.CacheGetChannel(channelID)
	if err != nil || channel == nil {
		return
	}
	fingerprint := model.KeyFingerprint(key)
	_, cfg := channel.EffectiveKeyQuota(fingerprint)
	if cfg == nil {
		return
	}
	periodStart := model.QuotaPeriodStart(*cfg, time.Now()).Unix()
	usage, err := model.IncrChannelKeyUsage(channelID, fingerprint, periodStart, int64(quota), int64(requests))
	if err != nil {
		common.SysError(common.LogText("failed to record channel key usage, pausing the key: channel_id=%d, key=%s, error=%v", channelID, fingerprint, err))
		if changed, pauseErr := model.SetChannelKeyQuotaPaused(channelID, fingerprint, true, keyQuotaReasonRecordFailed); pauseErr != nil {
			common.SysError(common.LogText("failed to pause channel key: channel_id=%d, key=%s, error=%v", channelID, fingerprint, pauseErr))
		} else if changed {
			notifyKeyQuota(channel, key, "paused", i18n.MsgChannelKeyQuotaPausedSubject, i18n.MsgChannelKeyQuotaRecordFailedContent, map[string]any{})
		}
		return
	}
	checkChannelKeyQuota(channel, key, *cfg, usage)
}

// checkChannelKeyQuota sends the warning and pauses the key once its usage
// reaches the respective line.
func checkChannelKeyQuota(channel *model.Channel, key string, cfg kitdto.KeyQuotaConfig, usage *model.ChannelKeyUsage) {
	fingerprint := usage.KeyHash
	if model.KeyQuotaWarnReached(cfg, usage.UsedQuota) && usage.WarnedAt == 0 {
		if marked, err := model.MarkChannelKeyUsage(channel.Id, fingerprint, usage.PeriodStart, "warned_at"); err == nil && marked {
			notifyKeyQuota(channel, key, "warn", i18n.MsgChannelKeyQuotaWarnSubject, i18n.MsgChannelKeyQuotaWarnContent, map[string]any{
				"Used":    formatKeyQuota(usage.UsedQuota),
				"Limit":   formatKeyQuota(cfg.MonthlyQuota),
				"Percent": fmt.Sprintf("%.1f", keyQuotaPercent(cfg, usage.UsedQuota)),
			})
		}
	}
	if !model.KeyQuotaStopReached(cfg, usage.UsedQuota) {
		return
	}
	changed, err := model.SetChannelKeyQuotaPaused(channel.Id, fingerprint, true, keyQuotaReasonStopLine)
	if err != nil {
		common.SysError(common.LogText("failed to pause channel key: channel_id=%d, key=%s, error=%v", channel.Id, fingerprint, err))
		return
	}
	if !changed {
		return
	}
	common.SysLog(common.LogText("channel key paused by its quota: channel_id=%d, key=%s", channel.Id, fingerprint))
	if marked, err := model.MarkChannelKeyUsage(channel.Id, fingerprint, usage.PeriodStart, "paused_at"); err == nil && marked {
		notifyKeyQuota(channel, key, "paused", i18n.MsgChannelKeyQuotaPausedSubject, i18n.MsgChannelKeyQuotaPausedContent, map[string]any{
			"Used":  formatKeyQuota(usage.UsedQuota),
			"Limit": formatKeyQuota(cfg.MonthlyQuota),
		})
	}
}

// upstreamExhaustedQuotaChannel returns the channel when err says the
// upstream quota or credit of its key ran out and the channel caps its keys,
// nil otherwise. Such a key cools down until its next reset instead of
// disabling the channel or the key.
func upstreamExhaustedQuotaChannel(channelID int, err *types.NewAPIError) *model.Channel {
	if !isUpstreamQuotaExhausted(err) {
		return nil
	}
	channel, cacheErr := model.CacheGetChannel(channelID)
	if cacheErr != nil || channel == nil {
		return nil
	}
	if cfg := channel.ChannelKeyQuota(); cfg == nil || !cfg.Enabled {
		return nil
	}
	return channel
}

// coolChannelKeyOnUpstreamExhaustion cools the key that failed with an
// upstream quota or credit exhaustion on a channel that caps its keys, until
// the resumer retries it (see ResumeChannelKeysBelowQuota). The pause notice
// goes out once per period. It reports whether the channel caps its keys, in
// which case the error must not disable the channel or the key.
func coolChannelKeyOnUpstreamExhaustion(channelError types.ChannelError, err *types.NewAPIError) bool {
	channel := upstreamExhaustedQuotaChannel(channelError.ChannelId, err)
	if channel == nil {
		return false
	}
	key := channelError.UsingKey
	if !channel.ChannelInfo.IsMultiKey {
		key = channel.Key
	}
	fingerprint := model.KeyFingerprint(key)
	_, cfg := channel.EffectiveKeyQuota(fingerprint)
	if cfg == nil {
		return false
	}
	changed, pauseErr := model.SetChannelKeyQuotaPaused(channel.Id, fingerprint, true, keyQuotaReasonUpstreamExhausted)
	if pauseErr != nil {
		common.SysError(common.LogText("failed to pause channel key: channel_id=%d, key=%s, error=%v", channel.Id, fingerprint, pauseErr))
		return true
	}
	if !changed {
		return true
	}
	common.SysLog(common.LogText("channel key paused by upstream quota exhaustion: channel_id=%d, key=%s", channel.Id, fingerprint))
	periodStart := model.QuotaPeriodStart(*cfg, time.Now()).Unix()
	if marked, err := model.MarkChannelKeyUsage(channel.Id, fingerprint, periodStart, "paused_at"); err == nil && marked {
		notifyKeyQuota(channel, key, "paused", i18n.MsgChannelKeyQuotaPausedSubject, i18n.MsgChannelKeyQuotaUpstreamExhaustedContent, map[string]any{})
	}
	return true
}

// RecordTaskChannelKeyUsage adjusts the key ledger for a later settlement of
// an async task. The key is the one the task kept, or the channel key of a
// single-key channel; a multi-key channel task without its key is skipped.
func RecordTaskChannelKeyUsage(task *model.Task, quota int) {
	if task == nil || quota == 0 {
		return
	}
	key := task.PrivateData.Key
	if key == "" {
		channel, err := model.CacheGetChannel(task.ChannelId)
		if err != nil || channel == nil || channel.ChannelInfo.IsMultiKey {
			return
		}
		key = channel.Key
	}
	RecordChannelKeyUsage(task.ChannelId, key, quota, 0)
}

// ResumeChannelKey enables a quota-paused key again now and records the
// resume for the current period. It reports whether the key was paused.
func ResumeChannelKey(channel *model.Channel, key string) (bool, error) {
	fingerprint := model.KeyFingerprint(key)
	changed, err := model.SetChannelKeyQuotaPaused(channel.Id, fingerprint, false, "")
	if err != nil || !changed {
		return changed, err
	}
	if _, cfg := channel.EffectiveKeyQuota(fingerprint); cfg != nil {
		periodStart := model.QuotaPeriodStart(*cfg, time.Now()).Unix()
		if _, err := model.MarkChannelKeyUsage(channel.Id, fingerprint, periodStart, "resumed_at"); err != nil {
			common.SysError(common.LogText("failed to record channel key resume: channel_id=%d, key=%s, error=%v", channel.Id, fingerprint, err))
		}
	}
	return true, nil
}

// ResumeChannelPausedKeys enables every quota-paused key of one channel now,
// keeping usage. It returns how many keys were resumed.
func ResumeChannelPausedKeys(channel *model.Channel) (int, error) {
	resumed := 0
	for i, key := range channel.QuotaKeys() {
		if channel.KeyQuotaStatus(i) != common.ChannelStatusQuotaPaused {
			continue
		}
		changed, err := ResumeChannelKey(channel, key)
		if err != nil {
			return resumed, err
		}
		if changed {
			resumed++
		}
	}
	return resumed, nil
}

// ResumeChannelKeysBelowQuota enables every quota-paused key whose current
// period usage is below its stop line, or that no quota applies to any more.
// A key cooled for upstream exhaustion waits for its next reset, unless it
// was cooled within the first day of its current period: the upstream may
// not have credited the renewed account yet, so that key is retried hourly
// through that day. The resume notice goes out once per period. It reads only
// stored state, so it is safe to run after a restart.
func ResumeChannelKeysBelowQuota(now time.Time) error {
	var channels []*model.Channel
	if err := model.DB.Find(&channels).Error; err != nil {
		return err
	}
	for _, channel := range channels {
		for i, key := range channel.QuotaKeys() {
			if channel.KeyQuotaStatus(i) != common.ChannelStatusQuotaPaused {
				continue
			}
			fingerprint := model.KeyFingerprint(key)
			_, cfg := channel.EffectiveKeyQuota(fingerprint)
			var periodStart int64
			if cfg != nil {
				periodStart = model.QuotaPeriodStart(*cfg, now).Unix()
				usage, err := model.GetChannelKeyUsage(channel.Id, fingerprint, periodStart)
				if err != nil {
					common.SysError(common.LogText("failed to read channel key usage: channel_id=%d, key=%s, error=%v", channel.Id, fingerprint, err))
					continue
				}
				if model.KeyQuotaStopReached(*cfg, usage.UsedQuota) {
					continue
				}
				if reason, cooledAt := channel.KeyStatusReason(i); reason == keyQuotaReasonUpstreamExhausted && cooledAt >= periodStart {
					sinceStart := time.Duration(cooledAt-periodStart) * time.Second
					if sinceStart >= upstreamCreditWindow || now.Sub(time.Unix(cooledAt, 0)) < upstreamCreditRetryInterval {
						continue
					}
				}
			}
			changed, err := model.SetChannelKeyQuotaPaused(channel.Id, fingerprint, false, "")
			if err != nil {
				common.SysError(common.LogText("failed to resume channel key: channel_id=%d, key=%s, error=%v", channel.Id, fingerprint, err))
				continue
			}
			if !changed {
				continue
			}
			common.SysLog(common.LogText("channel key resumed after its quota reset: channel_id=%d, key=%s", channel.Id, fingerprint))
			notify := true
			if cfg != nil {
				marked, err := model.MarkChannelKeyUsage(channel.Id, fingerprint, periodStart, "resumed_at")
				notify = err == nil && marked
			}
			if notify {
				notifyKeyQuota(channel, key, "resumed", i18n.MsgChannelKeyQuotaResumedSubject, i18n.MsgChannelKeyQuotaResumedContent, map[string]any{})
			}
		}
	}
	return nil
}

// StartChannelKeyQuotaResumer resumes quota-paused keys every minute on the
// master node.
func StartChannelKeyQuotaResumer() {
	channelKeyQuotaResumeOnce.Do(func() {
		if !common.IsMasterNode {
			return
		}
		gopool.Go(func() {
			ticker := time.NewTicker(channelKeyQuotaResumeInterval)
			defer ticker.Stop()
			for {
				runChannelKeyQuotaResumeOnce()
				<-ticker.C
			}
		})
	})
}

func runChannelKeyQuotaResumeOnce() {
	if !channelKeyQuotaResumeRunning.CompareAndSwap(false, true) {
		return
	}
	defer channelKeyQuotaResumeRunning.Store(false)
	if err := ResumeChannelKeysBelowQuota(time.Now()); err != nil {
		logger.LogWarn(context.Background(), common.LogText("channel key quota resume task failed: %v", err))
	}
}
