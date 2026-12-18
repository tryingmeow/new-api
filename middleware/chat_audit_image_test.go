package middleware

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"image"
	"image/color"
	"image/png"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func makeLargeTestPNG(t *testing.T, w, h int) ([]byte, string) {
	t.Helper()
	img := image.NewRGBA(image.Rect(0, 0, w, h))
	var state uint32 = 0x12345678
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			state = state*1664525 + 1013904223
			noise := uint8((state >> 24) & 0x0f)
			r := uint8((x*255/w + int(noise)) & 0xff)
			g := uint8((y*255/h + int(noise)) & 0xff)
			b := uint8((((x + y) * 127 / (w + h)) + int(noise)) & 0xff)
			img.SetRGBA(x, y, color.RGBA{R: r, G: g, B: b, A: 255})
		}
	}
	var buf bytes.Buffer
	require.NoError(t, png.Encode(&buf, img))
	raw := buf.Bytes()
	return raw, base64.StdEncoding.EncodeToString(raw)
}

func TestCompressAuditImagesPreservesDimensionsAcrossFormats(t *testing.T) {
	t.Setenv("CHAT_AUDIT_IMAGE_MIN_BYTES", "1024")
	origRaw, origB64 := makeLargeTestPNG(t, 512, 384)
	require.Greater(t, len(origRaw), 50*1024)

	payload := map[string]interface{}{
		"model": "gemini-4-hydrogen",
		"messages": []interface{}{
			map[string]interface{}{
				"role": "user",
				"content": []interface{}{
					map[string]interface{}{
						"type": "image_url",
						"image_url": map[string]interface{}{
							"url": "data:image/png;base64," + origB64,
						},
					},
					map[string]interface{}{
						"type": "image",
						"source": map[string]interface{}{
							"type":       "base64",
							"media_type": "image/png",
							"data":       origB64,
						},
					},
				},
			},
		},
		"contents": []interface{}{
			map[string]interface{}{
				"parts": []interface{}{
					map[string]interface{}{
						"inline_data": map[string]interface{}{
							"mime_type": "image/png",
							"data":      origB64,
						},
					},
				},
			},
		},
		"data": []interface{}{
			map[string]interface{}{
				"b64_json": origB64,
			},
		},
	}

	rawJSON, err := json.Marshal(payload)
	require.NoError(t, err)

	sanitized, model := sanitizeAuditRequest(rawJSON, false)
	assert.Equal(t, "gemini-4-hydrogen", model)
	root, ok := sanitized.(map[string]interface{})
	require.True(t, ok)

	// 1. OpenAI data URI
	msgs := root["messages"].([]interface{})
	content := msgs[0].(map[string]interface{})["content"].([]interface{})
	url := content[0].(map[string]interface{})["image_url"].(map[string]interface{})["url"].(string)
	require.True(t, strings.HasPrefix(url, "data:image/jpeg;base64,"))
	jpegBytes, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(url, "data:image/jpeg;base64,"))
	require.NoError(t, err)
	assert.Less(t, len(jpegBytes), len(origRaw)/2)
	cfg, format, err := image.DecodeConfig(bytes.NewReader(jpegBytes))
	require.NoError(t, err)
	assert.Equal(t, "jpeg", format)
	assert.Equal(t, 512, cfg.Width)
	assert.Equal(t, 384, cfg.Height)

	// 2. Anthropic source
	src := content[1].(map[string]interface{})["source"].(map[string]interface{})
	assert.Equal(t, "image/jpeg", src["media_type"])
	assert.Less(t, len(src["data"].(string)), len(origB64)/2)

	// 3. Gemini inline_data
	contents := root["contents"].([]interface{})
	inlineData := contents[0].(map[string]interface{})["parts"].([]interface{})[0].(map[string]interface{})["inline_data"].(map[string]interface{})
	assert.Equal(t, "image/jpeg", inlineData["mime_type"])
	assert.Less(t, len(inlineData["data"].(string)), len(origB64)/2)

	// 4. b64_json
	b64JSON := root["data"].([]interface{})[0].(map[string]interface{})["b64_json"].(string)
	assert.Less(t, len(b64JSON), len(origB64)/2)
}

func TestCompressAuditImagesCanBeDisabled(t *testing.T) {
	t.Setenv("CHAT_AUDIT_COMPRESS_IMAGES", "false")
	t.Setenv("CHAT_AUDIT_IMAGE_MIN_BYTES", "1024")
	_, origB64 := makeLargeTestPNG(t, 256, 256)
	origURI := "data:image/png;base64," + origB64
	rawJSON, err := json.Marshal(map[string]interface{}{
		"model": "test",
		"url":   origURI,
	})
	require.NoError(t, err)

	sanitized, _ := sanitizeAuditRequest(rawJSON, false)
	assert.Equal(t, origURI, sanitized.(map[string]interface{})["url"])
}
