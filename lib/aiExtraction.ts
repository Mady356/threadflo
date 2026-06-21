export type DesignDnaExtractionResult = {
  configured: boolean;
  suggestedAttributes: Array<{
    attribute_group: string;
    attribute_key: string;
    attribute_value: string;
    confidence: number;
    evidence_media_ids: string[];
    notes?: string | null;
  }>;
  suggestedComponents: Array<{
    component_type: string;
    component_name: string;
    description: string;
    confidence: number;
    evidence_media_ids: string[];
    notes?: string | null;
  }>;
  missingEvidence: Array<{
    evidence_role: string;
    reason: string;
    priority: "low" | "medium" | "high";
  }>;
  qualityWarnings: Array<{
    media_id: string;
    warning_type: string;
    message: string;
  }>;
  message?: string;
};

export const extractDesignDnaFromMedia = async (_productPassportId: string, _mediaIds: string[]): Promise<DesignDnaExtractionResult> => ({
  configured: false,
  suggestedAttributes: [],
  suggestedComponents: [],
  missingEvidence: [],
  qualityWarnings: [],
  message: "AI extraction is not configured.",
});

