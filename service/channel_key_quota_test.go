package service

import (
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync"
	"testing"
	"time"

	"github.com/QuantumNous/new-api/common"
	"github.com/QuantumNous/new-api/constant"
	"github.com/QuantumNous/new-api/model"
	kitdto "github.com/QuantumNous/new-api/relaykit/dto"
	"github.com/QuantumNous/new-api/relaykit/types"
	"github.com/QuantumNous/new-api/setting/system_setting"
	"github.com/gin-gonic/gin"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

const keyQuotaSettings = `{"key_quota":{"enabled":true,"monthly_quota":1000,"reset_day":1,"reset_hour":0,"stop_percent":90,"warn_percent":80}}`

func setupKeyQuotaTest(t *testing.T) {
	t.Helper()
	memoryCacheEnabled := common.MemoryCacheEnabled
	common.MemoryCacheEnabled = false
	t.Cleanup(func() {
		common.MemoryCacheEnabled = memoryCacheEnabled
		model.DB.Exec("DELETE FROM channels")
		model.DB.Exec("DELETE FROM abilities")
		model.DB.Exec("DELETE FROM channel_key_usages")
	})
}

func createKeyQuotaChannel(t *testing.T, key string, multiKey bool) *model.Channel {
	t.Helper()
	channel := &model.Channel{
		Name:          "quota",
		Key:           key,
		Status:        common.ChannelStatusEnabled,
		OtherSettings: keyQuotaSettings,
	}
	if multiKey {
		channel.ChannelInfo = model.ChannelInfo{IsMultiKey: true, MultiKeySize: 2, MultiKeyMode: constant.MultiKeyModePolling}
	}
	require.NoError(t, model.DB.Create(channel).Error)
	return channel
}

func storedQuotaChannel(t *testing.T, id int) *model.Channel {
	t.Helper()
	channel, err := model.GetChannelById(id, true)
	require.NoError(t, err)
	return channel
}

func TestQuotaPeriodBoundaries(t *testing.T) {
	loc := time.FixedZone("UTC+8", 8*3600)
	cases := []struct {
		name      string
		day, hour int
		now       time.Time
		start     time.Time
		next      time.Time
	}{
		{"day 31 clamps to Feb 28", 31, 0, time.Date(2026, 3, 10, 0, 0, 0, 0, loc), time.Date(2026, 2, 28, 0, 0, 0, 0, loc), time.Date(2026, 3, 31, 0, 0, 0, 0, loc)},
		{"day 31 clamps to Feb 29 in a leap year", 31, 0, time.Date(2028, 2, 29, 12, 0, 0, 0, loc), time.Date(2028, 2, 29, 0, 0, 0, 0, loc), time.Date(2028, 3, 31, 0, 0, 0, 0, loc)},
		{"before the reset hour is the previous period", 15, 9, time.Date(2026, 5, 15, 8, 59, 0, 0, loc), time.Date(2026, 4, 15, 9, 0, 0, 0, loc), time.Date(2026, 5, 15, 9, 0, 0, 0, loc)},
		{"at the reset time a new period starts", 15, 9, time.Date(2026, 5, 15, 9, 0, 0, 0, loc), time.Date(2026, 5, 15, 9, 0, 0, 0, loc), time.Date(2026, 6, 15, 9, 0, 0, 0, loc)},
		{"January wraps to December", 1, 6, time.Date(2026, 1, 1, 5, 0, 0, 0, loc), time.Date(2025, 12, 1, 6, 0, 0, 0, loc), time.Date(2026, 1, 1, 6, 0, 0, 0, loc)},
		{"day 30 in a 31-day month", 30, 0, time.Date(2026, 1, 31, 0, 0, 0, 0, loc), time.Date(2026, 1, 30, 0, 0, 0, 0, loc), time.Date(2026, 2, 28, 0, 0, 0, 0, loc)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			cfg := kitdto.KeyQuotaConfig{Enabled: true, MonthlyQuota: 1, ResetDay: tc.day, ResetHour: tc.hour}
			start := model.QuotaPeriodStart(cfg, tc.now)
			assert.True(t, tc.start.Equal(start), "start %s", start)
			assert.True(t, tc.next.Equal(model.QuotaNextReset(cfg, start)), "next %s", model.QuotaNextReset(cfg, start))
		})
	}
}

func TestKeyQuotaConfigValidate(t *testing.T) {
	valid := kitdto.KeyQuotaConfig{Enabled: true, MonthlyQuota: 100, ResetDay: 31, ResetHour: 23}
	require.NoError(t, valid.Validate())
	require.NoError(t, (&kitdto.KeyQuotaConfig{Enabled: true}).Validate(), "the amount is optional")
	for _, invalid := range []kitdto.KeyQuotaConfig{
		{Enabled: true, MonthlyQuota: -1},
		{Enabled: true, MonthlyQuota: 1, ResetDay: 32},
		{Enabled: true, MonthlyQuota: 1, ResetHour: 24},
		{Enabled: true, MonthlyQuota: 1, WarnPercent: 90, StopPercent: 90},
		{Enabled: true, MonthlyQuota: 1, StopPercent: 101},
	} {
		assert.Error(t, invalid.Validate(), "%+v", invalid)
	}
	assert.NoError(t, (&kitdto.KeyQuotaConfig{Enabled: false, ResetDay: 99}).Validate())
}

func TestRecordChannelKeyUsageWarnsAndPausesSingleKey(t *testing.T) {
	setupKeyQuotaTest(t)
	channel := createKeyQuotaChannel(t, "sk-single-key-0001", false)
	fingerprint := model.KeyFingerprint(channel.Key)

	RecordChannelKeyUsage(channel.Id, channel.Key, 850, 1)
	stored := storedQuotaChannel(t, channel.Id)
	assert.Equal(t, common.ChannelStatusEnabled, stored.Status)
	_, cfg := stored.EffectiveKeyQuota(fingerprint)
	require.NotNil(t, cfg)
	periodStart := model.QuotaPeriodStart(*cfg, time.Now()).Unix()
	usage, err := model.GetChannelKeyUsage(channel.Id, fingerprint, periodStart)
	require.NoError(t, err)
	assert.EqualValues(t, 850, usage.UsedQuota)
	assert.EqualValues(t, 1, usage.RequestCount)
	assert.NotZero(t, usage.WarnedAt)
	assert.Zero(t, usage.PausedAt)

	RecordChannelKeyUsage(channel.Id, channel.Key, 50, 1)
	stored = storedQuotaChannel(t, channel.Id)
	assert.Equal(t, common.ChannelStatusQuotaPaused, stored.Status)
	assert.Equal(t, keyQuotaReasonStopLine, stored.GetOtherInfo()["status_reason"])
	usage, err = model.GetChannelKeyUsage(channel.Id, fingerprint, periodStart)
	require.NoError(t, err)
	assert.EqualValues(t, 900, usage.UsedQuota)
	assert.NotZero(t, usage.PausedAt)

	// The channel test never re-enables a quota-paused channel.
	automaticEnable := common.AutomaticEnableChannelEnabled
	common.AutomaticEnableChannelEnabled = true
	t.Cleanup(func() { common.AutomaticEnableChannelEnabled = automaticEnable })
	assert.False(t, ShouldEnableChannel(nil, common.ChannelStatusQuotaPaused))
}

func TestRecordChannelKeyUsagePausesMultiKeyThenChannel(t *testing.T) {
	setupKeyQuotaTest(t)
	channel := createKeyQuotaChannel(t, "sk-multi-key-aaaa\nsk-multi-key-bbbb", true)

	RecordChannelKeyUsage(channel.Id, "sk-multi-key-bbbb", 950, 1)
	stored := storedQuotaChannel(t, channel.Id)
	assert.Equal(t, common.ChannelStatusEnabled, stored.Status)
	assert.Equal(t, common.ChannelStatusQuotaPaused, stored.ChannelInfo.MultiKeyStatusList[1])
	key, index, apiErr := stored.GetNextEnabledKey()
	require.Nil(t, apiErr)
	assert.Equal(t, "sk-multi-key-aaaa", key)
	assert.Equal(t, 0, index)

	RecordChannelKeyUsage(channel.Id, "sk-multi-key-aaaa", 900, 1)
	stored = storedQuotaChannel(t, channel.Id)
	assert.Equal(t, common.ChannelStatusQuotaPaused, stored.Status)
	assert.Equal(t, common.ChannelStatusQuotaPaused, stored.ChannelInfo.MultiKeyStatusList[0])
}

func TestRecordChannelKeyUsageFailsClosed(t *testing.T) {
	setupKeyQuotaTest(t)
	channel := createKeyQuotaChannel(t, "sk-fail-closed-0001", false)
	require.NoError(t, model.DB.Migrator().DropTable(&model.ChannelKeyUsage{}))
	t.Cleanup(func() { require.NoError(t, model.DB.AutoMigrate(&model.ChannelKeyUsage{})) })

	RecordChannelKeyUsage(channel.Id, channel.Key, 1, 1)
	assert.Equal(t, common.ChannelStatusQuotaPaused, storedQuotaChannel(t, channel.Id).Status)
}

func TestResumeChannelKeysAfterReset(t *testing.T) {
	setupKeyQuotaTest(t)
	channel := createKeyQuotaChannel(t, "sk-resume-key-aaaa\nsk-resume-key-bbbb", true)
	RecordChannelKeyUsage(channel.Id, "sk-resume-key-aaaa", 950, 1)
	RecordChannelKeyUsage(channel.Id, "sk-resume-key-bbbb", 950, 1)
	require.Equal(t, common.ChannelStatusQuotaPaused, storedQuotaChannel(t, channel.Id).Status)

	// Still within the period: usage is over the stop line, nothing resumes.
	require.NoError(t, ResumeChannelKeysBelowQuota(time.Now()))
	assert.Equal(t, common.ChannelStatusQuotaPaused, storedQuotaChannel(t, channel.Id).Status)

	cfg := *storedQuotaChannel(t, channel.Id).ChannelKeyQuota()
	afterReset := model.QuotaNextReset(cfg, model.QuotaPeriodStart(cfg, time.Now())).Add(time.Minute)
	require.NoError(t, ResumeChannelKeysBelowQuota(afterReset))
	stored := storedQuotaChannel(t, channel.Id)
	assert.Equal(t, common.ChannelStatusEnabled, stored.Status)
	assert.Empty(t, stored.ChannelInfo.MultiKeyStatusList)
	usage, err := model.GetChannelKeyUsage(channel.Id, model.KeyFingerprint("sk-resume-key-aaaa"), model.QuotaPeriodStart(cfg, afterReset).Unix())
	require.NoError(t, err)
	assert.Zero(t, usage.UsedQuota)
	assert.NotZero(t, usage.ResumedAt)
}

func TestResumeChannelPausedKeysResumesAll(t *testing.T) {
	setupKeyQuotaTest(t)
	channel := createKeyQuotaChannel(t, "sk-resume-all-aaaa\nsk-resume-all-bbbb", true)
	RecordChannelKeyUsage(channel.Id, "sk-resume-all-aaaa", 950, 1)
	RecordChannelKeyUsage(channel.Id, "sk-resume-all-bbbb", 950, 1)
	stored := storedQuotaChannel(t, channel.Id)
	require.Equal(t, common.ChannelStatusQuotaPaused, stored.Status)

	resumed, err := ResumeChannelPausedKeys(stored)
	require.NoError(t, err)
	assert.Equal(t, 2, resumed)
	stored = storedQuotaChannel(t, channel.Id)
	assert.Equal(t, common.ChannelStatusEnabled, stored.Status)
	assert.Empty(t, stored.ChannelInfo.MultiKeyStatusList)
}

func TestResumeLeavesManuallyDisabledChannel(t *testing.T) {
	setupKeyQuotaTest(t)
	channel := createKeyQuotaChannel(t, "sk-manual-0001", false)
	require.NoError(t, model.DB.Model(&model.Channel{}).Where("id = ?", channel.Id).Update("status", common.ChannelStatusManuallyDisabled).Error)

	RecordChannelKeyUsage(channel.Id, channel.Key, 950, 1)
	assert.Equal(t, common.ChannelStatusManuallyDisabled, storedQuotaChannel(t, channel.Id).Status)
	require.NoError(t, ResumeChannelKeysBelowQuota(time.Now().AddDate(0, 2, 0)))
	assert.Equal(t, common.ChannelStatusManuallyDisabled, storedQuotaChannel(t, channel.Id).Status)
}

func TestKeyMetaFollowsFingerprintAcrossKeyEdits(t *testing.T) {
	setupKeyQuotaTest(t)
	channel := createKeyQuotaChannel(t, "sk-meta-key-aaaa\nsk-meta-key-bbbb\nsk-meta-key-cccc", true)
	require.NoError(t, model.SaveChannelKeyMeta(channel.Id, model.KeyFingerprint("sk-meta-key-bbbb"), model.KeyMeta{Name: "B", QuotaMode: model.KeyQuotaModeInherit}))
	require.NoError(t, model.SaveChannelKeyMeta(channel.Id, model.KeyFingerprint("sk-meta-key-cccc"), model.KeyMeta{Name: "C", QuotaMode: model.KeyQuotaModeCustom, MonthlyQuota: 5000}))

	// Delete key b and move key c first.
	_, err := model.UpdateChannelLocked(channel.Id, func(stored *model.Channel) error {
		stored.Key = "sk-meta-key-cccc\nsk-meta-key-aaaa"
		return nil
	})
	require.NoError(t, err)

	stored := storedQuotaChannel(t, channel.Id)
	assert.NotContains(t, stored.ChannelInfo.KeyMeta, model.KeyFingerprint("sk-meta-key-bbbb"))
	rows := BuildChannelKeyRows(stored, nil, time.Now())
	require.Len(t, rows, 2)
	assert.Equal(t, "C", rows[0].Name)
	assert.Equal(t, model.KeyQuotaModeCustom, rows[0].QuotaMode)
	require.NotNil(t, rows[0].EffectiveQuota)
	assert.EqualValues(t, 5000, rows[0].EffectiveQuota.MonthlyQuota)
	assert.Equal(t, rows[1].PeriodStart, rows[0].PeriodStart, "a custom key keeps the channel period")
	assert.Equal(t, "sk-met…cccc", rows[0].Preview)
	assert.Equal(t, "", rows[1].Name)
	assert.Equal(t, model.KeyQuotaModeInherit, rows[1].QuotaMode)

	keys, err := model.GetChannelKeysByIDs([]int{channel.Id})
	require.NoError(t, err)
	assert.Equal(t, "sk-meta-key-cccc\nsk-meta-key-aaaa", keys[channel.Id])
	summary := BuildKeyQuotaSummary(rows)
	assert.True(t, summary.Enabled)
	assert.Equal(t, 2, summary.TotalKeys)
	assert.Equal(t, 2, summary.AvailableKeys)
	assert.EqualValues(t, 6000, summary.LimitQuota)

	assert.ErrorIs(t, model.SaveChannelKeyMeta(channel.Id, model.KeyFingerprint("sk-meta-key-bbbb"), model.KeyMeta{Name: "gone"}), model.ErrChannelKeyNotFound)
}

func TestKeyQuotaSummaryCountsUsableKeysOfAnEnabledQuota(t *testing.T) {
	setupKeyQuotaTest(t)
	channel := createKeyQuotaChannel(t, "sk-usable-key-aaaa\nsk-usable-key-bbbb\nsk-usable-key-cccc", true)
	require.NoError(t, model.SaveChannelKeyMeta(channel.Id, model.KeyFingerprint("sk-usable-key-cccc"), model.KeyMeta{QuotaMode: model.KeyQuotaModeCustom, MonthlyQuota: 5000}))
	RecordChannelKeyUsage(channel.Id, "sk-usable-key-aaaa", 950, 1)
	RecordChannelKeyUsage(channel.Id, "sk-usable-key-bbbb", 300, 1)
	_, err := model.UpdateChannelLocked(channel.Id, func(stored *model.Channel) error {
		stored.ChannelInfo.MultiKeyStatusList[1] = common.ChannelStatusManuallyDisabled
		return nil
	})
	require.NoError(t, err)

	usages, err := model.GetChannelKeyUsages([]int{channel.Id})
	require.NoError(t, err)
	summary := BuildKeyQuotaSummary(BuildChannelKeyRows(storedQuotaChannel(t, channel.Id), usages[channel.Id], time.Now()))
	assert.Equal(t, 1, summary.AvailableKeys)
	assert.Equal(t, 1, summary.PausedKeys)
	assert.EqualValues(t, 950, summary.UsedQuota, "the disabled key's usage is left out")
	assert.EqualValues(t, 6000, summary.LimitQuota, "the disabled key adds no capacity")

	// Turning the channel quota off leaves no key capped, custom ones included,
	// while a custom amount stays visible so editing the key keeps it.
	require.NoError(t, model.DB.Model(&model.Channel{}).Where("id = ?", channel.Id).Update("settings", `{"key_quota":{"enabled":false,"monthly_quota":1000}}`).Error)
	rows := BuildChannelKeyRows(storedQuotaChannel(t, channel.Id), nil, time.Now())
	for _, row := range rows {
		assert.Nil(t, row.EffectiveQuota, row.Preview)
		assert.Equal(t, model.KeyQuotaModeNone, row.QuotaMode)
	}
	assert.EqualValues(t, 5000, rows[2].CustomQuota)
	assert.Zero(t, rows[0].CustomQuota)
}

func TestKeyResetDayReplacesChannelResetDay(t *testing.T) {
	setupKeyQuotaTest(t)
	channel := createKeyQuotaChannel(t, "sk-reset-day-aaaa\nsk-reset-day-bbbb", true)
	fingerprintB := model.KeyFingerprint("sk-reset-day-bbbb")
	require.NoError(t, model.SaveChannelKeyMeta(channel.Id, fingerprintB, model.KeyMeta{QuotaMode: model.KeyQuotaModeInherit, ResetDay: 15}))
	stored := storedQuotaChannel(t, channel.Id)
	require.Contains(t, stored.ChannelInfo.KeyMeta, fingerprintB, "a reset day alone is kept")

	now := time.Date(2026, 11, 20, 12, 0, 0, 0, time.Local)
	rows := BuildChannelKeyRows(stored, nil, now)
	require.Len(t, rows, 2)
	assert.Zero(t, rows[0].ResetDay)
	assert.Equal(t, time.Date(2026, 12, 1, 0, 0, 0, 0, time.Local).Unix(), rows[0].NextResetAt)
	assert.Equal(t, 15, rows[1].ResetDay)
	assert.Equal(t, time.Date(2026, 11, 15, 0, 0, 0, 0, time.Local).Unix(), rows[1].PeriodStart)
	assert.Equal(t, time.Date(2026, 12, 15, 0, 0, 0, 0, time.Local).Unix(), rows[1].NextResetAt)
	require.NotNil(t, rows[1].EffectiveQuota)
	assert.EqualValues(t, 1000, rows[1].EffectiveQuota.MonthlyQuota, "the key keeps the channel amount")

	// The key is paused in its own period and resumes at its own reset.
	RecordChannelKeyUsage(channel.Id, "sk-reset-day-bbbb", 950, 1)
	require.Equal(t, common.ChannelStatusQuotaPaused, storedQuotaChannel(t, channel.Id).ChannelInfo.MultiKeyStatusList[1])
	_, cfg := stored.EffectiveKeyQuota(fingerprintB)
	nextReset := model.QuotaNextReset(*cfg, model.QuotaPeriodStart(*cfg, time.Now()))
	require.NoError(t, ResumeChannelKeysBelowQuota(nextReset.Add(-time.Minute)))
	assert.Equal(t, common.ChannelStatusQuotaPaused, storedQuotaChannel(t, channel.Id).ChannelInfo.MultiKeyStatusList[1])
	require.NoError(t, ResumeChannelKeysBelowQuota(nextReset.Add(time.Minute)))
	assert.NotContains(t, storedQuotaChannel(t, channel.Id).ChannelInfo.MultiKeyStatusList, 1)
}

func TestKeyQuotaWithoutChannelAmountOnlyCapsCustomKeys(t *testing.T) {
	setupKeyQuotaTest(t)
	channel := createKeyQuotaChannel(t, "sk-no-amount-aaaa\nsk-no-amount-bbbb", true)
	require.NoError(t, model.DB.Model(&model.Channel{}).Where("id = ?", channel.Id).Update("settings", `{"key_quota":{"enabled":true,"monthly_quota":0}}`).Error)
	require.NoError(t, model.SaveChannelKeyMeta(channel.Id, model.KeyFingerprint("sk-no-amount-bbbb"), model.KeyMeta{QuotaMode: model.KeyQuotaModeCustom, MonthlyQuota: 1000}))

	RecordChannelKeyUsage(channel.Id, "sk-no-amount-aaaa", 1000000, 1)
	RecordChannelKeyUsage(channel.Id, "sk-no-amount-bbbb", 950, 1)
	stored := storedQuotaChannel(t, channel.Id)
	assert.NotContains(t, stored.ChannelInfo.MultiKeyStatusList, 0, "a key without an amount never cools on usage")
	assert.NotContains(t, stored.ChannelInfo.MultiKeyStatusList, 1, "the default stop line is the whole amount")

	usages, err := model.GetChannelKeyUsages([]int{channel.Id})
	require.NoError(t, err)
	rows := BuildChannelKeyRows(stored, usages[channel.Id], time.Now())
	require.Len(t, rows, 2)
	assert.EqualValues(t, 1000000, rows[0].UsedQuota, "usage is still counted")
	assert.Nil(t, rows[0].Percent)
	require.NotNil(t, rows[1].Percent)
	assert.InDelta(t, 95, *rows[1].Percent, 0.001)
	summary := BuildKeyQuotaSummary(rows)
	assert.EqualValues(t, 1000950, summary.UsedQuota)
	assert.EqualValues(t, 1000, summary.LimitQuota)
	assert.InDelta(t, 95, summary.Percent, 0.001, "the percent compares only the capped keys")

	RecordChannelKeyUsage(channel.Id, "sk-no-amount-bbbb", 50, 1)
	assert.Equal(t, common.ChannelStatusQuotaPaused, storedQuotaChannel(t, channel.Id).ChannelInfo.MultiKeyStatusList[1])
}

func TestIsUpstreamQuotaExhausted(t *testing.T) {
	for _, tc := range []struct {
		name string
		err  *types.NewAPIError
		want bool
	}{
		{"OpenAI insufficient quota", types.WithOpenAIError(types.OpenAIError{Message: "You exceeded your current quota, please check your plan and billing details.", Type: "insufficient_quota", Code: "insufficient_quota"}, http.StatusTooManyRequests), true},
		{"Anthropic credit balance", types.WithClaudeError(types.ClaudeError{Type: "invalid_request_error", Message: "Your credit balance is too low to access the Anthropic API."}, http.StatusBadRequest), true},
		{"upstream new-api user quota", types.WithOpenAIError(types.OpenAIError{Message: "user quota is not enough", Type: "new_api_error", Code: "insufficient_user_quota"}, http.StatusForbidden), true},
		{"upstream new-api token quota", types.WithOpenAIError(types.OpenAIError{Message: "token quota is not enough", Type: "new_api_error", Code: "pre_consume_token_quota_failed"}, http.StatusForbidden), true},
		{"Aliyun arrearage", types.WithOpenAIError(types.OpenAIError{Message: "Access denied, please make sure your account is in good standing.", Type: "Arrearage", Code: "Arrearage"}, http.StatusBadRequest), true},
		{"adaptor-parsed status error", types.NewErrorWithStatusCode(errors.New("You exceeded your current quota"), types.ErrorCodeBadResponseStatusCode, http.StatusTooManyRequests), true},
		{"rate limit", types.WithOpenAIError(types.OpenAIError{Message: "Rate limit reached", Type: "requests", Code: "rate_limit_exceeded"}, http.StatusTooManyRequests), false},
		{"invalid key", types.WithOpenAIError(types.OpenAIError{Message: "Incorrect API key provided", Type: "invalid_request_error", Code: "invalid_api_key"}, http.StatusUnauthorized), false},
		{"local user quota", types.NewErrorWithStatusCode(errors.New("user quota is not enough"), types.ErrorCodeInsufficientUserQuota, http.StatusForbidden), false},
		{"local error carrying the message", types.NewError(errors.New("You exceeded your current quota"), types.ErrorCodeConvertRequestFailed), false},
		{"no error", nil, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			assert.Equal(t, tc.want, isUpstreamQuotaExhausted(tc.err))
		})
	}
}

func TestUpstreamQuotaExhaustionCoolsKeyUntilItsReset(t *testing.T) {
	setupKeyQuotaTest(t)
	autoDisable, errorLog := common.AutomaticDisableChannelEnabled, constant.ErrorLogEnabled
	common.AutomaticDisableChannelEnabled, constant.ErrorLogEnabled = false, false
	t.Cleanup(func() { common.AutomaticDisableChannelEnabled, constant.ErrorLogEnabled = autoDisable, errorLog })
	channel := createKeyQuotaChannel(t, "sk-exhausted-aaaa\nsk-exhausted-bbbb", true)
	fingerprintB := model.KeyFingerprint("sk-exhausted-bbbb")
	exhausted := types.WithOpenAIError(types.OpenAIError{Message: "You exceeded your current quota", Type: "insufficient_quota", Code: "insufficient_quota"}, http.StatusTooManyRequests)
	c, _ := gin.CreateTestContext(httptest.NewRecorder())
	c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
	common.SetContextKey(c, constant.ContextKeyChannelIsMultiKey, true)
	failKey := func(key string) {
		RecordPolicyFailure(c, channel.Id, exhausted, PolicyDecision{Action: "stop"})
		ProcessChannelError(c, *types.NewChannelError(channel.Id, channel.Type, channel.Name, true, key, false), exhausted, nil)
	}

	// Automatic disabling and the channel's auto ban are both off.
	failKey("sk-exhausted-bbbb")
	stored := storedQuotaChannel(t, channel.Id)
	assert.Equal(t, common.ChannelStatusEnabled, stored.Status)
	assert.Equal(t, common.ChannelStatusQuotaPaused, stored.ChannelInfo.MultiKeyStatusList[1])
	assert.Equal(t, "Upstream quota exhausted", stored.ChannelInfo.MultiKeyDisabledReason[1])
	events := RequestPolicy(c).Events()
	assert.Equal(t, "key_disable_requested", events[len(events)-1].Health)
	_, cfg := stored.EffectiveKeyQuota(fingerprintB)
	periodStart := model.QuotaPeriodStart(*cfg, time.Now())
	usage, err := model.GetChannelKeyUsage(channel.Id, fingerprintB, periodStart.Unix())
	require.NoError(t, err)
	assert.NotZero(t, usage.PausedAt)

	// Usage is below the stop line, yet the resumer waits for the key's reset.
	require.NoError(t, ResumeChannelKeysBelowQuota(time.Now()))
	assert.Equal(t, common.ChannelStatusQuotaPaused, storedQuotaChannel(t, channel.Id).ChannelInfo.MultiKeyStatusList[1])

	resumed, err := ResumeChannelPausedKeys(storedQuotaChannel(t, channel.Id))
	require.NoError(t, err)
	assert.Equal(t, 1, resumed, "a manual resume still works")
	assert.NotContains(t, storedQuotaChannel(t, channel.Id).ChannelInfo.MultiKeyStatusList, 1)

	failKey("sk-exhausted-bbbb")
	require.NoError(t, ResumeChannelKeysBelowQuota(time.Now()))
	require.Equal(t, common.ChannelStatusQuotaPaused, storedQuotaChannel(t, channel.Id).ChannelInfo.MultiKeyStatusList[1])
	require.NoError(t, ResumeChannelKeysBelowQuota(model.QuotaNextReset(*cfg, periodStart).Add(time.Minute)))
	assert.NotContains(t, storedQuotaChannel(t, channel.Id).ChannelInfo.MultiKeyStatusList, 1)

	// Without the cap the error keeps the upstream behavior.
	require.NoError(t, model.DB.Model(&model.Channel{}).Where("id = ?", channel.Id).Update("settings", `{"key_quota":{"enabled":false,"monthly_quota":1000}}`).Error)
	failKey("sk-exhausted-aaaa")
	assert.Empty(t, storedQuotaChannel(t, channel.Id).ChannelInfo.MultiKeyStatusList)
	events = RequestPolicy(c).Events()
	assert.Equal(t, "unchanged", events[len(events)-1].Health)
}

// An upstream may credit a renewed account hours after the key's reset. A key
// that ran out within the first day of its period is retried hourly through
// that day; one that ran out later waits for its next reset. The retries send
// at most one pause and one resume notice per period.
func TestUpstreamExhaustionAfterResetIsRetriedHourly(t *testing.T) {
	setupKeyQuotaTest(t)
	autoDisable, errorLog, notifyLimit := common.AutomaticDisableChannelEnabled, constant.ErrorLogEnabled, constant.NotifyLimitCount
	client, workerURL := httpClient, system_setting.WorkerUrl
	fetch := system_setting.GetFetchSetting()
	fetchSetting := *fetch
	t.Cleanup(func() {
		common.AutomaticDisableChannelEnabled, constant.ErrorLogEnabled, constant.NotifyLimitCount = autoDisable, errorLog, notifyLimit
		httpClient, system_setting.WorkerUrl = client, workerURL
		*fetch = fetchSetting
		model.DB.Exec("DELETE FROM users WHERE username = ?", "key-quota-root")
	})
	common.AutomaticDisableChannelEnabled, constant.ErrorLogEnabled, constant.NotifyLimitCount = false, false, 100

	var mutex sync.Mutex
	notices := map[string]int{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var payload WebhookPayload
		if common.DecodeJson(r.Body, &payload) == nil {
			mutex.Lock()
			notices[payload.Type]++
			mutex.Unlock()
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(server.Close)
	httpClient, system_setting.WorkerUrl = server.Client(), ""
	fetch.EnableSSRFProtection = false
	setting, err := common.Marshal(kitdto.UserSetting{NotifyType: kitdto.NotifyTypeWebhook, WebhookUrl: server.URL})
	require.NoError(t, err)
	require.NoError(t, model.DB.Create(&model.User{Username: "key-quota-root", Role: common.RoleRootUser, Status: common.UserStatusEnabled, Setting: string(setting), AffCode: "key-quota-root"}).Error)

	exhausted := types.WithOpenAIError(types.OpenAIError{Message: "Your credit balance is too low", Type: "invalid_request_error"}, http.StatusBadRequest)
	for _, multiKey := range []bool{true, false} {
		t.Run(fmt.Sprintf("multi-key=%v", multiKey), func(t *testing.T) {
			keys, key, keyIndex := "sk-credit-aaaa", "sk-credit-aaaa", 0
			if multiKey {
				keys, key, keyIndex = "sk-credit-aaaa\nsk-credit-bbbb", "sk-credit-bbbb", 1
			}
			channel := createKeyQuotaChannel(t, keys, multiKey)
			fingerprint := model.KeyFingerprint(key)
			c, _ := gin.CreateTestContext(httptest.NewRecorder())
			c.Request = httptest.NewRequest(http.MethodPost, "/v1/chat/completions", nil)
			common.SetContextKey(c, constant.ContextKeyChannelIsMultiKey, multiKey)
			// coolAt fails the key upstream and stores at as the time it cooled.
			coolAt := func(at time.Time) {
				ProcessChannelError(c, *types.NewChannelError(channel.Id, channel.Type, channel.Name, multiKey, key, false), exhausted, nil)
				stored := storedQuotaChannel(t, channel.Id)
				require.Equal(t, common.ChannelStatusQuotaPaused, stored.KeyQuotaStatus(keyIndex))
				if multiKey {
					stored.ChannelInfo.MultiKeyDisabledTime[keyIndex] = at.Unix()
					require.NoError(t, model.DB.Model(stored).Update("channel_info", stored.ChannelInfo).Error)
					return
				}
				info := stored.GetOtherInfo()
				info["status_time"] = at.Unix()
				stored.SetOtherInfo(info)
				require.NoError(t, model.DB.Model(stored).Update("other_info", stored.OtherInfo).Error)
			}
			cooledAfterResume := func(now time.Time) bool {
				require.NoError(t, ResumeChannelKeysBelowQuota(now))
				return storedQuotaChannel(t, channel.Id).KeyQuotaStatus(keyIndex) == common.ChannelStatusQuotaPaused
			}
			_, cfg := storedQuotaChannel(t, channel.Id).EffectiveKeyQuota(fingerprint)
			start := model.QuotaPeriodStart(*cfg, time.Now())

			coolAt(start.Add(30 * time.Minute))
			assert.True(t, cooledAfterResume(start.Add(89*time.Minute)), "not retried within the hour")
			assert.False(t, cooledAfterResume(start.Add(91*time.Minute)), "retried after an hour")
			coolAt(start.Add(95 * time.Minute))
			assert.False(t, cooledAfterResume(start.Add(156*time.Minute)), "retried again after the next hour")

			coolAt(start.Add(25 * time.Hour))
			assert.True(t, cooledAfterResume(start.Add(30*time.Hour)), "a key that ran out after the first day waits")
			assert.False(t, cooledAfterResume(model.QuotaNextReset(*cfg, start).Add(time.Minute)), "resumed at its next reset")

			mutex.Lock()
			defer mutex.Unlock()
			assert.Equal(t, 1, notices[keyQuotaNotifyType(channel.Id, fingerprint, "paused")], "one pause notice in the period")
			assert.Equal(t, 2, notices[keyQuotaNotifyType(channel.Id, fingerprint, "resumed")], "one resume notice in each period")
		})
	}
}
