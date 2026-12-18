package middleware

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/color"
	"image/draw"
	_ "image/gif"
	"image/jpeg"
	_ "image/png"
	"os"
	"strconv"
	"strings"

	_ "golang.org/x/image/webp"
)

const (
	defaultChatAuditImageJPEGQuality = 75
	defaultChatAuditImageMinB64Bytes = 64 * 1024
	maxChatAuditImagePixels          = 64_000_000
)

func chatAuditImageCompressionOptions() (enabled bool, quality int, minB64Bytes int) {
	if strings.EqualFold(strings.TrimSpace(os.Getenv("CHAT_AUDIT_COMPRESS_IMAGES")), "false") {
		return false, 0, 0
	}
	quality = defaultChatAuditImageJPEGQuality
	if v, err := strconv.Atoi(strings.TrimSpace(os.Getenv("CHAT_AUDIT_IMAGE_JPEG_QUALITY"))); err == nil && v >= 1 && v <= 100 {
		quality = v
	}
	minB64Bytes = defaultChatAuditImageMinB64Bytes
	if v, err := strconv.Atoi(strings.TrimSpace(os.Getenv("CHAT_AUDIT_IMAGE_MIN_BYTES"))); err == nil && v >= 0 {
		minB64Bytes = v
	}
	return true, quality, minB64Bytes
}

func compressAuditImages(value interface{}) interface{} {
	enabled, quality, minB64Bytes := chatAuditImageCompressionOptions()
	if !enabled {
		return value
	}
	return walkCompressAuditImages(value, quality, minB64Bytes)
}

func walkCompressAuditImages(value interface{}, quality, minB64Bytes int) interface{} {
	switch typed := value.(type) {
	case map[string]interface{}:
		if compressStructuredImageObject(typed, quality, minB64Bytes) {
			return typed
		}
		for key, child := range typed {
			if key == "b64_json" {
				if rawB64, ok := child.(string); ok {
					if compressed, changed := reencodeBase64ImageToJPEG(rawB64, quality, minB64Bytes); changed {
						typed[key] = compressed
						continue
					}
				}
			}
			typed[key] = walkCompressAuditImages(child, quality, minB64Bytes)
		}
		return typed
	case []interface{}:
		for i, child := range typed {
			typed[i] = walkCompressAuditImages(child, quality, minB64Bytes)
		}
		return typed
	case string:
		if compressed, changed := compressDataURIImage(typed, quality, minB64Bytes); changed {
			return compressed
		}
		return typed
	default:
		return value
	}
}

func compressStructuredImageObject(obj map[string]interface{}, quality, minB64Bytes int) bool {
	dataVal, ok := obj["data"].(string)
	if !ok || len(dataVal) < minB64Bytes {
		return false
	}
	mimeKey := ""
	for _, k := range []string{"media_type", "mime_type", "mimeType"} {
		if v, ok := obj[k].(string); ok && strings.HasPrefix(strings.ToLower(strings.TrimSpace(v)), "image/") {
			mimeKey = k
			break
		}
	}
	if mimeKey == "" {
		return false
	}
	compressed, changed := reencodeBase64ImageToJPEG(dataVal, quality, minB64Bytes)
	if !changed {
		return true
	}
	obj["data"] = compressed
	obj[mimeKey] = "image/jpeg"
	return true
}

func compressDataURIImage(s string, quality, minB64Bytes int) (string, bool) {
	if len(s) < minB64Bytes || !strings.HasPrefix(s, "data:image/") {
		return s, false
	}
	comma := strings.IndexByte(s, ',')
	if comma <= 0 || comma > 96 {
		return s, false
	}
	header := strings.ToLower(s[:comma])
	if !strings.Contains(header, ";base64") {
		return s, false
	}
	compressed, changed := reencodeBase64ImageToJPEG(s[comma+1:], quality, minB64Bytes)
	if !changed {
		return s, false
	}
	return "data:image/jpeg;base64," + compressed, true
}

func reencodeBase64ImageToJPEG(b64 string, quality, minB64Bytes int) (string, bool) {
	if len(b64) < minB64Bytes {
		return b64, false
	}
	raw, err := decodeBase64Flexible(b64)
	if err != nil || len(raw) == 0 {
		return b64, false
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(raw))
	if err != nil || cfg.Width <= 0 || cfg.Height <= 0 {
		return b64, false
	}
	if int64(cfg.Width)*int64(cfg.Height) > maxChatAuditImagePixels {
		return b64, false
	}
	img, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		return b64, false
	}
	src := flattenOpaqueImage(img)
	var out bytes.Buffer
	if err := jpeg.Encode(&out, src, &jpeg.Options{Quality: quality}); err != nil {
		return b64, false
	}
	if out.Len() == 0 || out.Len() >= len(raw) {
		return b64, false
	}
	return base64.StdEncoding.EncodeToString(out.Bytes()), true
}

func decodeBase64Flexible(s string) ([]byte, error) {
	cleaned := strings.TrimSpace(s)
	if raw, err := base64.StdEncoding.DecodeString(cleaned); err == nil {
		return raw, nil
	}
	return base64.RawStdEncoding.DecodeString(strings.TrimRight(cleaned, "="))
}

func flattenOpaqueImage(img image.Image) image.Image {
	type opaquer interface {
		Opaque() bool
	}
	if o, ok := img.(opaquer); ok && o.Opaque() {
		return img
	}
	bounds := img.Bounds()
	dst := image.NewRGBA(image.Rect(0, 0, bounds.Dx(), bounds.Dy()))
	draw.Draw(dst, dst.Bounds(), &image.Uniform{C: color.White}, image.Point{}, draw.Src)
	draw.Draw(dst, dst.Bounds(), img, bounds.Min, draw.Over)
	return dst
}
