package model

import (
	"database/sql/driver"
	"fmt"

	"github.com/QuantumNous/new-api/common"
)

type ModelInputModalities []string

// Value stores the short list as JSON text in every supported database.
func (modalities ModelInputModalities) Value() (driver.Value, error) {
	if modalities == nil {
		return nil, nil
	}
	data, err := common.Marshal(modalities)
	if err != nil {
		return nil, err
	}
	return string(data), nil
}

func (modalities *ModelInputModalities) Scan(value any) error {
	switch data := value.(type) {
	case nil:
		*modalities = nil
		return nil
	case string:
		return common.UnmarshalJsonStr(data, modalities)
	case []byte:
		return common.Unmarshal(data, modalities)
	default:
		return fmt.Errorf("unexpected model input modalities column type %T", value)
	}
}

func (mi *Model) validPublicSpecs() bool {
	if mi.NameRule != NameRuleExact &&
		(mi.ContextLength != nil && *mi.ContextLength != 0 ||
			mi.MaxOutputTokens != nil && *mi.MaxOutputTokens != 0 || len(mi.InputModalities) > 0) {
		return false
	}
	if !publicTokenLimitsValid(mi.ContextLength, mi.MaxOutputTokens) || len(mi.InputModalities) > 5 {
		return false
	}
	seen := make(map[string]bool, len(mi.InputModalities))
	for _, modality := range mi.InputModalities {
		switch modality {
		case "text", "image", "audio", "video", "file":
		default:
			return false
		}
		if seen[modality] {
			return false
		}
		seen[modality] = true
	}
	return true
}

func publicTokenLimitsValid(contextLength, maxOutput *int32) bool {
	if contextLength != nil && *contextLength < 0 || maxOutput != nil && *maxOutput < 0 {
		return false
	}
	return contextLength == nil || *contextLength == 0 || maxOutput == nil || *maxOutput <= *contextLength
}
